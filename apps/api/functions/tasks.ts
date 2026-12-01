import { action, query, mutation } from "@fhara/runtime/functions";
import type { MutationCtx } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { internal } from "@fhara/runtime/api";
import { scheduleDecisionEvaluation } from "./lib/calibration/store";
import type { Doc, Id } from "@fhara/runtime/data";
import {
  assertProjectAccess,
  assertTaskAccess,
  canViewProject,
  getViewerId,
  visibleProjectIds,
} from "./lib/authz";
import { isPersonalConversation } from "./lib/conversationShape";
import { refreshAgentStatus } from "./orchestration";
import { onTaskSettled } from "./prFeedback";
import { onIssueTaskChanged } from "./issueIntake";
import { taskStatus } from "./schema";
import { permissionModeValidator, projectDefaultPermissionMode } from "./lib/permissionModes";
import { admitTaskInput } from "./lib/taskInputGuard";
import { touchBriefQuestion } from "./briefs";
import { commandNeedsChatContext } from "./lib/chat/intent";
import { projectTeamIds } from "./lib/projectTeam";
import { invokedSkillsField } from "./lib/invokedSkillsSchema";
import { assertInvokedSkills, resolveInvokedSkills } from "./lib/chat/invokedSkills";
import { appendAgentEvent, appendTaskEvent } from "./lib/taskEvents";
import { patchTask, syncTaskThread } from "./lib/threadIndex";
import { routingHintValidator } from "./lib/routingHint";
import { resolveNewTaskRouting } from "./lib/taskPool";
import { hintForCommand, routedOwners } from "./lib/chat/taskAssignees";
import { classifyCommandRouting } from "./lib/chat/commandRouting";
import { cheapestChatConfig } from "./lib/chat/llm";
import { loadProviderPool } from "./lib/llmResolver";

/** A worker currently holds an unexpired lease on the task (e.g. resuming it). */
function holdsLiveLease(task: Doc<"tasks">): boolean {
  return Boolean(task.workerId) && (task.leaseExpiresAt ?? 0) > Date.now();
}

/**
 * Close a task's approvals in the given statuses as "cancelled" (no user
 * decision; ignored by the permission broker and by the worker's resume
 * selection). The previous status is appended to the row's history.
 */
async function closeApprovals(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  statuses: ReadonlyArray<"pending" | "approved" | "rejected">,
  reason: string,
  now: number
): Promise<number> {
  const rows = await ctx.db
    .query("approvals")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .collect();
  let closed = 0;
  for (const row of rows) {
    if (!(statuses as readonly string[]).includes(row.status)) continue;
    await ctx.db.patch(row._id, {
      status: "cancelled",
      resolvedAt: row.resolvedAt ?? now,
      history: [
        ...(row.history ?? []),
        { at: now, from: row.status, to: "cancelled", reason },
      ],
    });
    closed++;
  }
  return closed;
}

export const listByProject = query({
  args: { projectId: v.id("projects"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    return await ctx.db
      .query("tasks")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? 200, 1), 500));
  },
});

export const listAll = query({
  args: {},
  handler: async (ctx) => {
    const tasks = await ctx.db.query("tasks").order("desc").take(500);
    const viewerId = await getViewerId(ctx);
    if (!viewerId) return tasks;
    // With an identity present, apply the same per-project visibility as
    // listByProject/get: tasks belonging to projects owned by someone else
    // are hidden (mirrors projects.list). Local mode without an identity
    // keeps returning everything.
    const visible: typeof tasks = [];
    for (const task of tasks) {
      const project = await ctx.db.get(task.projectId);
      if (canViewProject(viewerId, project)) {
        visible.push(task);
      }
    }
    return visible;
  },
});

export const get = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) return null;
    await assertProjectAccess(ctx, task.projectId);
    return task;
  },
});

/**
 * Project ids that have a task in flight (queued/running/needs_approval/
 * waiting_input). The sidebar badge uses it so an idle project does not read
 * "in progress".
 */
export const activeTaskProjectIds = query({
  args: {},
  handler: async (ctx) => {
    // Bounded per status and limited to projects the caller may see.
    const visible = await visibleProjectIds(ctx);
    const ids = new Set<string>();
    for (const status of ["queued", "running", "needs_approval", "waiting_input"] as const) {
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(500);
      for (const row of rows) {
        if (visible.has(row.projectId as string)) ids.add(row.projectId as string);
      }
    }
    return [...ids];
  },
});

export const createFromCommand = mutation({
  args: {
    projectId: v.id("projects"),
    command: v.string(),
    title: v.optional(v.string()),
    assignedAgentIds: v.optional(v.array(v.id("agents"))),
    /** Chat the command came from; its context is taken from that chat only. */
    conversationId: v.optional(v.id("conversations")),
    /** Plan 020: the mode chosen in the composer; defaults to the project's. */
    permissionMode: v.optional(permissionModeValidator),
    /** Plan 049: workspace choice; falls back to the source conversation's. */
    workspaceStrategy: v.optional(v.union(v.literal("local"), v.literal("worktree"))),
    /** Shadow Agent: Reviewer observes this task; defaults to the project's. */
    shadowAgent: v.optional(v.boolean()),
    /**
     * false: the command is already composed from the chat (a CTO offer and
     * the request it answered), so no earlier chat turns are appended.
     */
    conversationContext: v.optional(v.boolean()),
    /**
     * The chat reply whose Create task offer this task comes from: the
     * offer is marked used (messages.taskOffer.usedTaskId). Creating from
     * an offer that is already used returns that task instead of a second.
     */
    offerMessageId: v.optional(v.id("messages")),
    /** Paradev C3: skills to inline in every run (a "/task" from a skill message). */
    invokedSkills: invokedSkillsField,
    /** P1a: chat's routing decision (lib/routingHint.ts); an offer's own hint is used when absent. */
    routingHint: v.optional(routingHintValidator),
    /** Plan 063: a due date stated with the request (ms epoch); absent = none. */
    dueAt: v.optional(v.number()),
    /**
     * Plan 022, durable command receipt: a retried dispatch of the same command
     * returns the task it already created instead of planning a second one. The
     * key is namespaced by its source ("chat:<messageId>", "sched:<id>:<at>"),
     * so several creation paths share the one column (tasks.idempotencyKey).
     */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await assertProjectAccess(ctx, args.projectId);
    // The receipt is read before anything else: a replayed dispatch is a no-op,
    // not a second task with its own planning run.
    const receiptKey = args.idempotencyKey?.trim();
    if (receiptKey) {
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", receiptKey))
        .collect();
      // A key used in another project is that project's receipt, never ours.
      const receipt = rows.find((row) => row.projectId === args.projectId);
      if (receipt) return receipt._id;
    }
    const offerMessage = args.offerMessageId ? await ctx.db.get(args.offerMessageId) : null;
    if (args.offerMessageId) {
      if (!offerMessage || offerMessage.authorType !== "agent") throw new Error("Offer message not found");
      const offerConversation = offerMessage.conversationId ? await ctx.db.get(offerMessage.conversationId) : null;
      const inProject =
        offerMessage.projectId === args.projectId || (offerConversation !== null && offerConversation.projectId === args.projectId);
      if (!inProject) throw new Error("Offer message does not belong to this project");
      const used = offerMessage.taskOffer?.usedTaskId;
      if (used && (await ctx.db.get(used))) return used;
    }
    // The chat the command came from must belong to this project: a task
    // used to store any conversationId verbatim, so its stage cards could be
    // posted into another project's (or a personal) chat. A personal chat
    // qualifies only once it is attached to this project (plan 039).
    const sourceConversation = args.conversationId ? await ctx.db.get(args.conversationId) : null;
    if (args.conversationId) {
      if (!sourceConversation || sourceConversation.projectId !== args.projectId) {
        throw new Error("Conversation does not belong to this project");
      }
    }
    const rawCommand = args.command.trim();
    if (!rawCommand) throw new Error("Command is required");
    if (rawCommand.length > 4000) throw new Error("Command is too long (max 4000 characters)");

    // Validate the requested assignees: every id must exist, and when the
    // project has a defined team (agentIds non-empty) every id must be a
    // member of it. The ids were previously stored verbatim, which let a
    // task pull any global agent into any project (spec §9.2). The error
    // names the offending id so callers can fix their request.
    if (args.assignedAgentIds) {
      const team = project.agentIds ?? [];
      for (const agentId of args.assignedAgentIds) {
        const agent = await ctx.db.get(agentId);
        if (!agent) {
          throw new Error(`Assigned agent not found: ${agentId}`);
        }
        if (team.length > 0 && !team.includes(agentId)) {
          throw new Error(
            `Assigned agent ${agentId} is not a member of this project's team`
          );
        }
      }
    }
    const title =
      args.title?.trim() ||
      (rawCommand.length > 80 ? rawCommand.slice(0, 80) + "..." : rawCommand);

    // Conversation context: only for a command that points back at the
    // chat ("kerjakan yang tadi"), deduped, error-filtered. Unrelated
    // earlier turns appended to a self-contained command steer the planner
    // to old topics (night e2e B2).
    // Do NOT leak LLM/agent error chatter into the task command.
    const isErrorChatter = (content: string) =>
      /I couldn'?t reply|No LLM API key|LLM request failed|Unexpected non-whitespace|Check global LLM settings|I can'?t run shell|Gue nggak bisa jalanin|nggak punya akses terminal/i.test(content);
    // A personal chat's messages carry no projectId (D1): read them by
    // conversation instead of by project.
    const history = sourceConversation && isPersonalConversation(sourceConversation)
      ? await ctx.db
          .query("messages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", sourceConversation._id))
          .order("desc")
          .take(30)
      : await ctx.db
          .query("messages")
          .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
          .order("desc")
          .take(30);
    // The current user message is inserted before the task is created
    // (chat send path), so it is always in this history — echoing it back
    // as "Conversation context" just doubles the command with itself.
    const conversationMsgs = history.filter(
      (m) =>
        !m.taskId &&
        // Never borrow context from another chat in the same project.
        (!args.conversationId || m.conversationId === args.conversationId) &&
        !isErrorChatter(m.content) &&
        m.authorType === "user" &&
        m.content.trim() !== rawCommand.trim()
    );
    // Only include context if the user message itself is short / ambiguous
    const needsContext = args.conversationContext !== false && commandNeedsChatContext(rawCommand);
    const historyLines = needsContext
      ? conversationMsgs.slice(0, 2).reverse().map((m) => `${m.authorType === "user" ? "User" : "Agent"}: ${m.content.slice(0, 500)}`).join("\n\n")
      : "";
    const contextBlock = historyLines ? `\n\n--- Conversation context ---\n${historyLines}` : "";
    let command = rawCommand + contextBlock;
    if (command.length > 4000) {
      const room = Math.max(0, 4000 - rawCommand.length - "\n\n--- Conversation context ---\n".length);
      command = rawCommand + "\n\n--- Conversation context ---\n" + historyLines.slice(-room);
    }

    // Paradev C3: the skills invoked on the message this task comes from (the
    // offer answers it), or given with the command; checked against the team.
    const sourceMessage = offerMessage?.replyToMessageId ? await ctx.db.get(offerMessage.replyToMessageId) : null;
    // A skill removed since the message was sent is dropped, not an error.
    const skillTeam = args.invokedSkills?.length || sourceMessage?.invokedSkills?.length
      ? await Promise.all((await projectTeamIds(ctx, project)).map((id) => ctx.db.get(id)))
      : [];
    const invokedSkills = args.invokedSkills?.length
      ? await assertInvokedSkills(ctx, args.invokedSkills, skillTeam)
      : (await resolveInvokedSkills(ctx, sourceMessage?.invokedSkills, skillTeam)).skills.map((s) => s.name);

    // P1a: one pool rule for every creation path (CTO + owners + Reviewer + QA), and the routing hint.
    const routing = await resolveNewTaskRouting(ctx, project, {
      command: rawCommand,
      requested: args.assignedAgentIds,
      hint: args.routingHint,
      offer: offerMessage?.taskOffer,
    });
    const now = Date.now();
    const taskId = await ctx.db.insert("tasks", {
      projectId: args.projectId,
      title,
      command,
      ...(invokedSkills.length ? { invokedSkills } : {}),
      status: "queued",
      assignedAgentIds: routing.assignedAgentIds,
      ...(routing.routingHint ? { routingHint: routing.routingHint } : {}),
      ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      permissionMode: args.permissionMode ?? projectDefaultPermissionMode(project),
      ...(args.workspaceStrategy ?? sourceConversation?.workspaceStrategy
        ? { workspaceStrategy: args.workspaceStrategy ?? sourceConversation?.workspaceStrategy }
        : {}),
      ...(args.shadowAgent ?? project.shadowAgentDefault ? { shadowAgent: true } : {}),
      ...(args.dueAt ? { dueAt: args.dueAt } : {}),
      ...(receiptKey ? { idempotencyKey: receiptKey } : {}),
      updatedAt: now,
    });
    await syncTaskThread(ctx, taskId, { seen: true }); // Paradev B1 thread list
    await ctx.db.insert("messages", {
      projectId: args.projectId,
      taskId,
      authorType: "user",
      // The thread shows what the user asked; the context block lives on the
      // task command for the worker only.
      content: rawCommand,
    });
    if (offerMessage) {
      await ctx.db.patch(offerMessage._id, {
        taskOffer: { ...(offerMessage.taskOffer ?? { kind: "implementation" }), usedTaskId: taskId, usedAt: now },
      });
    }
    return taskId;
  },
});

/**
 * A task command the server received with no chat turn behind it (the TaskBoard,
 * the web's "/task"): one classifier call names WHO, exactly as chat does, and
 * the same pool/hint rules every other creation path uses store the result
 * (plan 021). The mutation above stays the one writer; this is where the
 * routing decision comes from when no chat turn made it.
 *
 * It is an action, not part of the mutation: the classifier is a network call,
 * and a mutation runs inside the database's write transaction.
 */
export const createFromCommandRouted = action({
  args: {
    projectId: v.id("projects"),
    command: v.string(),
    title: v.optional(v.string()),
    assignedAgentIds: v.optional(v.array(v.id("agents"))),
    conversationId: v.optional(v.id("conversations")),
    permissionMode: v.optional(permissionModeValidator),
    shadowAgent: v.optional(v.boolean()),
    conversationContext: v.optional(v.boolean()),
    offerMessageId: v.optional(v.id("messages")),
    invokedSkills: invokedSkillsField,
    dueAt: v.optional(v.number()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const project = await assertProjectAccess(ctx, args.projectId);
    const ids = await projectTeamIds(ctx, project);
    const team = (await Promise.all(ids.map((id) => ctx.db.get(id))))
      .filter((agent): agent is Doc<"agents"> => Boolean(agent) && agent!.isEnabled !== false)
      .map((agent) => ({ _id: String(agent._id), name: agent.name, role: agent.role, capabilities: agent.capabilities ?? undefined }));
    // The offer already carries chat's decision, and a command the caller
    // already routed needs no second opinion.
    const routing = args.offerMessageId
      ? null
      : await classifyCommandRouting({
          text: args.command,
          team,
          config: await cheapestChatConfig(await loadProviderPool(ctx)),
        });
    const hint = routing ? hintForCommand(args.command, team, { routed: routedOwners(routing, team) }) : null;
    return await ctx.runMutation(internal.tasks.createFromCommand, {
      projectId: args.projectId,
      command: args.command,
      ...(args.title ? { title: args.title } : {}),
      ...(args.assignedAgentIds ? { assignedAgentIds: args.assignedAgentIds } : {}),
      ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...(args.shadowAgent === undefined ? {} : { shadowAgent: args.shadowAgent }),
      ...(args.conversationContext === undefined ? {} : { conversationContext: args.conversationContext }),
      ...(args.offerMessageId ? { offerMessageId: args.offerMessageId } : {}),
      ...(args.invokedSkills ? { invokedSkills: args.invokedSkills } : {}),
      ...(args.dueAt ? { dueAt: args.dueAt } : {}),
      ...(args.idempotencyKey ? { idempotencyKey: args.idempotencyKey } : {}),
      ...(hint ? { routingHint: hint } : {}),
    });
  },
});

export const remove = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    if (task.status === "running") {
      throw new Error("Running tasks cannot be deleted");
    }
    if (holdsLiveLease(task)) {
      throw new Error("A worker is resuming this task; cancel it first");
    }

    const deleteByTask = async (
      table:
        | "messages"
        | "approvals"
        | "taskEvents"
        | "fileChanges"
        | "subtasks"
        | "executions"
        | "evaluations"
        | "plans"
        | "taskContexts"
        | "taskBriefs"
        | "agentEvents"
        | "delegations"
        | "lifecycleHistory"
        | "taskPushes"
        | "subtaskLive"
    ) => {
      const records = await ctx.db
        .query(table)
        .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
        .collect();
      for (const record of records) await ctx.db.delete(record._id);
    };

    for (const table of [
      "messages",
      "approvals",
      "taskEvents",
      "fileChanges",
      "subtasks",
      "executions",
      "evaluations",
      "plans",
      "taskContexts",
      "taskBriefs",
      "agentEvents",
      "delegations",
      "lifecycleHistory",
      "taskPushes",
      "subtaskLive",
    ] as const) {
      await deleteByTask(table);
    }
    // legacy: rows of the removed direct threads (stream rows, tool output bodies).
    for (const row of await ctx.db.query("threadStreams").withIndex("by_task", (q) => q.eq("taskId", args.taskId)).collect()) {
      await ctx.db.delete(row._id);
    }
    for (const row of await ctx.db.query("eventBodies").withIndex("by_task_and_seq", (q) => q.eq("taskId", args.taskId)).collect()) {
      await ctx.db.delete(row._id);
    }
    // Post-push feedback loop: the task's PR reactions and notifications.
    for (const status of ["open", "resolved"] as const) {
      const notes = await ctx.db
        .query("notifications")
        .withIndex("by_task_and_status", (q) => q.eq("taskId", args.taskId).eq("status", status))
        .collect();
      for (const note of notes) await ctx.db.delete(note._id);
    }
    const reactions = await ctx.db
      .query("prReactions")
      .withIndex("by_owner_task", (q) => q.eq("ownerTaskId", args.taskId))
      .collect();
    for (const reaction of reactions) await ctx.db.delete(reaction._id);
    // Nothing syncs the sidebar row after the task is gone; take it with us.
    const threadRow = await ctx.db
      .query("threadIndex")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .unique();
    if (threadRow) await ctx.db.delete(threadRow._id);
    await ctx.db.delete(args.taskId);
    return true;
  },
});

export const cancel = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    // failed is terminal too: overwriting it would erase the failure reason
    // and completedAt (root AGENTS.md terminal-status rule).
    if (["done", "rejected", "failed", "cancelled"].includes(task.status)) return false;
    const now = Date.now();
    await patchTask(ctx, args.taskId, {
      // A user stop is its own terminal status, never a failure.
      status: "cancelled",
      errorMessage: "Cancelled by user",
      completedAt: now,
      updatedAt: now,
      workerId: undefined,
      leaseExpiresAt: undefined,
    });

    // Post-push feedback loop: a cancelled PR fix frees the PR for the
    // next reaction and refreshes the owner's notifications.
    if (task.prFix || task.reviewFix) {
      const cancelled = await ctx.db.get(task._id);
      if (cancelled) await onTaskSettled(ctx, cancelled);
      if (cancelled) await onIssueTaskChanged(ctx, cancelled);
    }

    // Clean up what the cancelled run left open (core M8): pending
    // approvals would otherwise stay actionable in the inbox, and running
    // executions would read "running" until their lease lapsed and then
    // "Worker lease expired".
    // Decision Outcome Calibration: a cancelled run's decisions get labels.
    await scheduleDecisionEvaluation(ctx, task._id);
    const cancelledApprovals = await closeApprovals(ctx, task._id, ["pending"], "task_cancelled", now);
    const affectedAgents = new Set<Id<"agents">>();
    let cancelledExecutions = 0;
    const executions = await ctx.db
      .query("executions")
      .withIndex("by_task", (q) => q.eq("taskId", task._id))
      .collect();
    for (const execution of executions) {
      if (
        execution.status !== "running" &&
        execution.status !== "queued" &&
        execution.status !== "waiting_approval"
      ) {
        continue;
      }
      await ctx.db.patch(execution._id, {
        status: "cancelled",
        error: "Cancelled by user",
        leaseExpiresAt: undefined,
        completedAt: now,
      });
      cancelledExecutions++;
      if (execution.agentId) affectedAgents.add(execution.agentId);
    }
    const subtasks = await ctx.db
      .query("subtasks")
      .withIndex("by_task", (q) => q.eq("taskId", task._id))
      .collect();
    for (const subtask of subtasks) {
      if (subtask.status === "running" || subtask.status === "waiting_approval") {
        await ctx.db.patch(subtask._id, { status: "blocked", error: "Cancelled by user" });
      } else if (subtask.status === "pending" || subtask.status === "ready" || subtask.status === "blocked") {
        // Never started: the stop settles it as skipped, not left waiting.
        await ctx.db.patch(subtask._id, { status: "skipped", error: "Cancelled by user", completedAt: now });
      }
    }
    for (const agentId of affectedAgents) await refreshAgentStatus(ctx, agentId);

    await appendTaskEvent(ctx, {
      taskId: task._id,
      projectId: task.projectId,
      type: "task.cancelled",
      payload: { cancelledApprovals, cancelledExecutions },
      level: "warn",
    });
    return true;
  },
});

export const retry = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    await requeueForRetry(ctx, task);
    return true;
  },
});

/**
 * Manual retry: re-queue a non-running task, keeping completed subtasks.
 * Shared by tasks.retry and the Reviewer's "Replan with this note" on a
 * finished task (which also sets planReviewNote so the worker replans).
 */
export async function requeueForRetry(
  ctx: MutationCtx,
  task: Doc<"tasks">,
  extra: { planReviewNote?: string } = {}
): Promise<void> {
  const args = { taskId: task._id };
  if (task.status === "running") throw new Error("Running tasks cannot be retried");
  // A needs_approval task a worker is resuming holds a live lease:
  // re-queuing it would run it twice.
  if (holdsLiveLease(task)) {
    throw new Error("A worker is resuming this task; wait or cancel it first");
  }
    const now = Date.now();
    // The previous attempt's approvals are superseded: a pending one would
    // stay actionable, an old rejection would make the resumed run reject
    // again (and the broker deny), and an old approval must not silently
    // grant the new attempt. History is kept on each row.
    await closeApprovals(ctx, task._id, ["pending", "approved", "rejected"], "task_retried", now);
    await patchTask(ctx, args.taskId, {
      status: "queued",
      workerId: undefined,
      leaseExpiresAt: undefined,
      errorMessage: undefined,
      completedAt: undefined,
      updatedAt: now,
      replanCount: 0,
      // Manual retry resets the stale-recovery budget (Phase 4
      // hardening): a human deliberately re-queuing the task starts
      // its recovery count over. Automatic stale recovery
      // (orchestration.recoverStale) does the opposite — it INCREMENTS
      // the count and never resets it, so a poisoned plan still hits
      // the recovery bound.
      recoveryCount: 0,
      ...(extra.planReviewNote ? { planReviewNote: extra.planReviewNote } : {}),
    });
    // Reset only the subtasks that never finished, so the worker
    // replans the remaining work cleanly. Completed subtasks keep their
    // status and output (Phase 4): a manual retry resumes from them —
    // the worker's state builder skips completed keys — instead of
    // silently re-executing (and re-paying for) work already done.
    const subs = await ctx.db.query("subtasks").withIndex("by_task", (q) => q.eq("taskId", args.taskId)).collect();
    for (const s of subs) {
      if (s.status === "completed") continue;
      await ctx.db.patch(s._id, { status: "pending", error: undefined, attempts: 0, completedAt: undefined });
    }
    await appendTaskEvent(ctx, {
      taskId: task._id,
      projectId: task.projectId,
      type: "task.retried",
      payload: {
        prevStatus: task.status,
        previousRecoveryCount: task.recoveryCount ?? 0,
      },
      level: "info",
    });
}

export const answerQuestion = mutation({
  args: {
    taskId: v.id("tasks"),
    answer: v.string(),
    // The question the UI showed. When given, the answer lands only if that
    // exact question is still the open one (a re-asked question refuses).
    question: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    const answer = args.answer.trim();
    if (answer.length === 0) {
      return { applied: false as const, reason: "empty_answer" as const };
    }
    // Single input guard: terminal, pending approval, or a question that is
    // no longer open all refuse (fail closed) before anything is written.
    const admission = await admitTaskInput(ctx, args.taskId, "answer", { expectedQuestion: args.question });
    if (!admission.ok) return { applied: false as const, reason: admission.reason };
    const now = Date.now();
    // The answer is recorded undelivered; the requeued run renders it into
    // the next agent prompt and only then marks it delivered.
    await recordTaskInput(ctx, task, "answer", answer, now, task.pendingQuestion);
    // Plan L3: an answered question leaves the brief's open questions.
    await touchBriefQuestion(ctx, task, { resolve: task.pendingQuestion });
    await appendTaskEvent(ctx, {
      taskId: task._id,
      projectId: task.projectId,
      type: "task.input_answered",
      payload: { answer: answer.slice(0, 500) },
      level: "info",
    });
    await emitCanonical(ctx, task.projectId, task._id, undefined, undefined, "message.created", { answer: answer.slice(0, 500) });
    await patchTask(ctx, args.taskId, {
      status: "queued",
      pendingQuestion: undefined,
      pendingOptions: undefined,
      workerId: undefined,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    return { applied: true as const };
  },
});

/** Steering: hand a user instruction to the running (or queued) task.
 *  Refused while the task waits on an approval, so a steer can never be
 *  read as the answer to a permission prompt. The instruction is recorded
 *  undelivered; the worker folds it into the next agent prompt it builds
 *  and only then marks it delivered. */
export const steerTask = mutation({
  args: { taskId: v.id("tasks"), instruction: v.string() },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    return await steerWith(ctx, task, args.instruction);
  },
});

/**
 * Steer a task through the single input guard (shared by steerTask and the
 * Reviewer's "Replan with this note" on a running task).
 */
export async function steerWith(ctx: MutationCtx, task: Doc<"tasks">, rawInstruction: string) {
  const instruction = rawInstruction.trim();
  if (instruction.length === 0) {
    return { applied: false as const, reason: "empty_instruction" as const };
  }
  const admission = await admitTaskInput(ctx, task._id, "steer");
  if (!admission.ok) return { applied: false as const, reason: admission.reason };
  const now = Date.now();
  await recordTaskInput(ctx, task, "steer", instruction, now);
  await appendTaskEvent(ctx, {
    taskId: task._id,
    projectId: task.projectId,
    type: "task.steered",
    payload: { instruction: instruction.slice(0, 500) },
    level: "info",
  });
  await emitCanonical(ctx, task.projectId, task._id, undefined, undefined, "message.created", { instruction: instruction.slice(0, 500) });
  return { applied: true as const };
}

/** Append one canonical event with a monotonic sequence. */
async function emitCanonical(
  ctx: any,
  projectId: Id<"projects">,
  taskId: Id<"tasks">,
  executionId: Id<"executions"> | undefined,
  agentId: Id<"agents"> | undefined,
  type: string,
  payload: any
): Promise<Id<"agentEvents">> {
  return appendAgentEvent(ctx, { projectId, taskId, executionId, agentId, type, payload });
}

/**
 * Shared persistence for ask_user answers and steering instructions: one
 * `taskInputs` row, `delivered: false` until the worker renders it into a
 * prompt. (M9 root cause: this used to append to the latest taskContexts
 * row, which silently did nothing when no row existed yet and was
 * overwritten by the worker's next context upsert, while the mutation still
 * reported `applied: true`.)
 */
async function recordTaskInput(
  ctx: any,
  task: Doc<"tasks">,
  kind: "steer" | "answer",
  text: string,
  now: number,
  question?: string
): Promise<void> {
  await ctx.db.insert("taskInputs", {
    taskId: task._id,
    projectId: task.projectId,
    kind,
    text: text.slice(0, 2000),
    ...(question ? { question: question.slice(0, 2000) } : {}),
    delivered: false,
    createdAt: now,
  });
}
