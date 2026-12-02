import { query, mutation } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { assertProjectAccess, canViewProject, getAccessibleConversation, getViewerId, getVisibleTask } from "./lib/authz";
import { recordAudit } from "./lib/recordAudit";
import { onPlanApproved, onPlanRejected } from "./planReview";
import { scheduleDecisionEvaluation } from "./lib/calibration/store";
import { resolveCommandApproval, resolveNativeWriteApproval } from "./commandApprovals";
import { isCommandApprovalKind } from "./lib/commandApprovalKinds";
import { signalApprovalDecision } from "./taskSignals";
import { appendTaskEvent } from "./lib/taskEvents";
import { approvalFingerprint, checkShown } from "./lib/approvalFingerprint";
import { threadTaskRows } from "./lib/threadTaskRows";

/** O6: optional binding of a decision to what the user was shown. */
const shownArgs = { fingerprint: v.optional(v.string()), shownAt: v.optional(v.number()) };

export const listPendingAll = query({
  args: {},
  handler: async (ctx) => {
    const viewerId = await getViewerId(ctx);
    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .order("desc")
      .collect();
    const visible: any[] = [];
    for (const approval of approvals) {
      if (viewerId && !canViewProject(viewerId, await ctx.db.get(approval.projectId))) continue;
      visible.push({ ...approval, fingerprint: await approvalFingerprint(approval) });
    }
    return visible;
  },
});

/** Pending approvals of one project (index-backed; the chat reads this, not listPendingAll). */
export const listPendingForProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const viewerId = await getViewerId(ctx);
    if (!canViewProject(viewerId, await ctx.db.get(args.projectId))) return [];
    const rows = await ctx.db
      .query("approvals")
      .withIndex("by_project_and_status", (q) => q.eq("projectId", args.projectId).eq("status", "pending"))
      .order("desc")
      .take(100);
    return await Promise.all(rows.map(async (row) => ({ ...row, fingerprint: await approvalFingerprint(row) })));
  },
});

/**
 * Pending approvals of one thread: the approvals of the tasks this thread
 * started. A thread's composer answers only the decisions its own work
 * raised; the project's inbox still reads `listPendingForProject`.
 */
export const listPendingForConversation = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    await getAccessibleConversation(ctx, args.conversationId);
    const tasks = await threadTaskRows(ctx, args.conversationId);
    const rows: any[] = [];
    for (const task of tasks) {
      const pending = await ctx.db
        .query("approvals")
        .withIndex("by_task", (q) => q.eq("taskId", task._id))
        .collect();
      for (const row of pending) if (row.status === "pending") rows.push(row);
    }
    rows.sort((a, b) => b._creationTime - a._creationTime);
    return await Promise.all(rows.map(async (row) => ({ ...row, fingerprint: await approvalFingerprint(row) })));
  },
});

export const approve = mutation({
  args: { approvalId: v.id("approvals"), ...shownArgs },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new Error("Approval not found");
    await assertProjectAccess(ctx, approval.projectId);
    if (approval.status !== "pending") {
      throw new Error(`Approval already ${approval.status}`);
    }
    const shown = await checkShown(approval, args);
    if (!shown.ok) throw new Error(shown.reason);
    // In-process command waits record a decision the worker reads (one-time allow).
    if (isCommandApprovalKind(approval.kind)) {
      await resolveCommandApproval(ctx, approval, "allow");
      return true;
    }
    if ((approval.payload as { inlineToolCall?: unknown } | undefined)?.inlineToolCall === true) {
      await resolveNativeWriteApproval(ctx, approval, "allow");
      return true;
    }
    const now = Date.now();
    await ctx.db.patch(args.approvalId, { status: "approved", resolvedAt: now });
    // Durable signal + wake, in this same mutation (taskSignals.ts).
    await signalApprovalDecision(ctx, { ...approval, status: "approved", resolvedAt: now }, "approved");
    // Plan Inspector: an approved plan re-queues its task (planReview.ts).
    if (approval.kind === "plan") await onPlanApproved(ctx, approval);
    await appendTaskEvent(ctx, {
      taskId: approval.taskId,
      projectId: approval.projectId,
      type: "approval.approved",
      eventKey: `approval.approved:${approval._id}`,
      payload: { kind: approval.kind, summary: approval.summary },
      subtaskKey: approval.subtaskKey,
      level: "info",
    });
    await recordAudit(ctx, {
      tool: "approval",
      action: "approval.approve",
      decision: "allowed",
      target: approval.summary,
      projectId: approval.projectId,
      taskId: approval.taskId,
      details: { kind: approval.kind, ...(approval.toolName ? { toolName: approval.toolName } : {}) },
    });
    return true;
  },
});

export const reject = mutation({
  args: { approvalId: v.id("approvals"), ...shownArgs },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new Error("Approval not found");
    await assertProjectAccess(ctx, approval.projectId);
    if (approval.status !== "pending") {
      throw new Error(`Approval already ${approval.status}`);
    }
    const shown = await checkShown(approval, args);
    if (!shown.ok) throw new Error(shown.reason);
    if (isCommandApprovalKind(approval.kind)) {
      await resolveCommandApproval(ctx, approval, "deny");
      return true;
    }
    if ((approval.payload as { inlineToolCall?: unknown } | undefined)?.inlineToolCall === true) {
      await resolveNativeWriteApproval(ctx, approval, "deny");
      return true;
    }
    const now = Date.now();
    await ctx.db.patch(args.approvalId, { status: "rejected", resolvedAt: now });
    await signalApprovalDecision(ctx, { ...approval, status: "rejected", resolvedAt: now }, "rejected");
    // Plan Inspector: a rejected plan ends its task as rejected.
    if (approval.kind === "plan") await onPlanRejected(ctx, approval);
    // Decision Outcome Calibration: a human rejection is an outcome signal.
    await scheduleDecisionEvaluation(ctx, approval.taskId);
    await appendTaskEvent(ctx, {
      taskId: approval.taskId,
      projectId: approval.projectId,
      type: "approval.rejected",
      eventKey: `approval.rejected:${approval._id}`,
      payload: { kind: approval.kind, summary: approval.summary },
      subtaskKey: approval.subtaskKey,
      level: "warn",
    });
    await recordAudit(ctx, {
      tool: "approval",
      action: "approval.reject",
      decision: "denied",
      target: approval.summary,
      projectId: approval.projectId,
      taskId: approval.taskId,
      details: { kind: approval.kind, ...(approval.toolName ? { toolName: approval.toolName } : {}) },
    });
    return true;
  },
});

/**
 * Hold: keep the approval pending but record the user's decision to
 * postpone it. The approval stays actionable (approve/reject later);
 * the hold is visible in the task timeline as `approval.held`.
 */
export const hold = mutation({
  args: { approvalId: v.id("approvals"), ...shownArgs },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) throw new Error("Approval not found");
    await assertProjectAccess(ctx, approval.projectId);
    if (approval.status !== "pending") {
      throw new Error(`Approval already ${approval.status}`);
    }
    await appendTaskEvent(ctx, {
      taskId: approval.taskId,
      projectId: approval.projectId,
      type: "approval.held",
      payload: { kind: approval.kind, summary: approval.summary },
      subtaskKey: approval.subtaskKey,
      level: "warn",
    });
    return true;
  },
});

export const getById = query({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args) => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval) return null;
    await assertProjectAccess(ctx, approval.projectId);
    return approval;
  },
});

export const listByTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return [];
    return await ctx.db
      .query("approvals")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .collect();
  },
});
