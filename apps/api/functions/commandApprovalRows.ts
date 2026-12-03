import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { appendTaskEvent } from "./lib/taskEvents";
import { recordAudit } from "./lib/recordAudit";
import { projectTeamIds } from "./lib/projectTeam";
import { normalizeRoleKey } from "./lib/roles";

export type CommandApprovalBase = Omit<Doc<"approvals">, "_id" | "_creationTime" | "status" | "offerAlways"> & {
  payload: Record<string, unknown>;
  subtaskKey?: string;
  offerAlways: boolean;
};

/** An approved row decided without the user (mode, rule or exact entry), with its event and audit row. */
export async function insertAutoApproved(
  ctx: MutationCtx,
  base: CommandApprovalBase,
  how: { mode: string; reason: string; actor: string; details?: Record<string, unknown> }
): Promise<Id<"approvals">> {
  const now = Date.now();
  const approvalId = await ctx.db.insert("approvals", {
    ...base,
    status: "approved",
    resolvedAt: now,
    decidedBy: "auto",
    decision: "allow",
    history: [{ at: now, status: "approved", by: "auto", mode: how.mode, reason: how.reason }],
  });
  await appendTaskEvent(ctx, {
    taskId: base.taskId,
    projectId: base.projectId,
    type: "approval.auto_approved",
    payload: { kind: "run_command", summary: base.summary, subtaskKey: base.subtaskKey, mode: how.mode, reason: how.reason },
    subtaskKey: base.subtaskKey,
    level: "info",
  });
  await recordAudit(ctx, {
    actor: how.actor,
    tool: "run_command",
    action: "approval.auto_approve",
    decision: "allowed",
    target: String(base.payload.command ?? base.summary),
    projectId: base.projectId,
    taskId: base.taskId,
    details: { mode: how.mode, reason: how.reason, approvalId, ...how.details },
  });
  return approvalId;
}

/** A pending card. `quiet` (D7, under review) holds the "approval requested" event until the Reviewer hands it over. */
export async function insertPendingCard(
  ctx: MutationCtx,
  base: CommandApprovalBase,
  how: { mode: string; reason: string; review?: Record<string, unknown>; quiet?: boolean }
): Promise<Id<"approvals">> {
  const now = Date.now();
  const approvalId = await ctx.db.insert("approvals", {
    ...base,
    ...(how.review ? { payload: { ...base.payload, review: how.review } } : {}),
    status: "pending",
    history: [{ at: now, status: "pending", mode: how.mode, reason: how.reason }],
  });
  if (!how.quiet) await announceCard(ctx, base, approvalId);
  return approvalId;
}

export async function announceCard(
  ctx: MutationCtx,
  row: Pick<Doc<"approvals">, "taskId" | "projectId" | "kind" | "summary" | "subtaskKey" | "executionId">,
  approvalId: Id<"approvals">
) {
  await appendTaskEvent(ctx, {
    taskId: row.taskId,
    projectId: row.projectId,
    type: "approval.requested",
    payload: { kind: row.kind, summary: row.summary, subtaskKey: row.subtaskKey, inline: true, approvalId },
    executionId: row.executionId,
    subtaskKey: row.subtaskKey,
    level: "warn",
  });
}

/** The project's enabled agent playing `role` (D7: the Reviewer), or null. */
export async function projectRoleAgent(ctx: MutationCtx, project: Doc<"projects">, role: string): Promise<Doc<"agents"> | null> {
  for (const id of await projectTeamIds(ctx, project)) {
    const agent = await ctx.db.get(id);
    if (agent && agent.isEnabled !== false && normalizeRoleKey(agent.role) === role) return agent;
  }
  return null;
}
