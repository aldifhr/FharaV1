/**
 * Task creation from a project chat (moved out of chat.ts, P1a): an explicit
 * command ("/task …", "kerjakan …", "kerjakan itu" after an offer) and a bare
 * go reply ("gas", "lanjut") after a Create task offer. Every path picks its
 * pool through lib/chat/taskAssignees.ts and stores the routing hint on the
 * task (tasks.routingHint), so the worker planner starts from chat's routing.
 */
import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import type { PermissionMode } from "../permissionModes";
import type { RoutingHint } from "../routingHint";
import { targetsOutsideRepo } from "./intent";
import { isCtoRole, roleLabel } from "../roles";
import { writerForMentioned } from "./mentionedWriter";
import { type ChatAgent } from "./team";
import { hintForCommand, resolveTaskAssignees, routedOwners } from "./taskAssignees";
import type { RoutingClassification } from "./routingClassification";

export type ChatTaskArgs = {
  projectId: Id<"projects">;
  conversationId?: Id<"conversations">;
  preferredAgentIds?: Id<"agents">[];
  userMessageId: Id<"messages">;
  permissionMode?: PermissionMode;
};

export const TERMINAL_TASK_STATUSES = ["done", "rejected", "failed", "blocked", "cancelled"];

/** How a live task's status reads in chat ("waiting for your approval", …). */
export function liveTaskStatusText(status: string): string {
  if (status === "needs_approval") return "waiting for your approval";
  if (status === "waiting_input") return "waiting for your answer";
  return status.replace("_", " ");
}

/**
 * The line posted when the same command already has a live task. The creation
 * path used to return silently, which reads as "nothing happened" — and a task
 * parked in `paused` (a provider hold, a user pause) or `needs_approval` counts
 * as live, so it would block every later attempt at the same work without ever
 * saying so.
 */
export function duplicateTaskLine(task: { title: string; status: string }): string {
  const status = liveTaskStatusText(task.status);
  const next =
    task.status === "paused"
      ? "Resume it to continue."
      : task.status === "needs_approval" || task.status === "waiting_input"
        ? "Answer it to continue."
        : "Finish or cancel it before asking for the same work again.";
  return `Task already exists: "${task.title}" is ${status}. ${next}`;
}

/** Refusal copy for a request that targets a path outside the repository. */
export function outsideRepoReply(text: string, outsidePath: string): string {
  const indonesian = /\b(hapus|ubah|edit|tambah\w*|buat\w*|dan|yang|tolong|jangan)\b/i.test(text) && /\b(dan|yang|tolong|hapus|buat\w*)\b/i.test(text);
  return indonesian
    ? `Saya tidak membuat task untuk ini: \`${outsidePath}\` ada di luar repository project. Tim hanya mengubah file di dalam folder project.`
    : `I won't create a task for this: \`${outsidePath}\` is outside the project repository. The team only changes files inside the project folder.`;
}

/** The offer a task is started from (findOfferedTask). */
export type StartOffer = {
  command: string;
  title?: string;
  reply: string;
  messageId?: Id<"messages">;
  assigneeAgentId?: string;
  hint?: RoutingHint;
};

/**
 * Creates the task (idempotent per live command) and posts System's
 * "Task created · planning" line with the assignment card.
 */
async function createChatTask(
  ctx: ActionCtx,
  args: ChatTaskArgs,
  opts: {
    command: string;
    title: string;
    team: ChatAgent[];
    assignees: ChatAgent[];
    hint: RoutingHint;
    conversationContext?: boolean;
    offerMessageId?: Id<"messages">;
    failureHint: string;
  }
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api } = (await import("../../_generated/api")) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- listByProject rows
  const existing = (await ctx.runQuery(api.tasks.listByProject, { projectId: args.projectId })) as any[];
  const live = existing.find(
    (t) => t.command === opts.command && !TERMINAL_TASK_STATUSES.includes(t.status)
  );
  if (live) {
    // Never a silent no-op: name the task that already covers this exact
    // request and how to move it forward.
    await ctx.runMutation(internal.chatContext.insertSystemLine, {
      projectId: args.projectId,
      conversationId: args.conversationId,
      replyToMessageId: args.userMessageId,
      content: duplicateTaskLine(live),
    });
    return;
  }
  const scope = { projectId: args.projectId, conversationId: args.conversationId, replyToMessageId: args.userMessageId };
  const { assignees } = opts;
  // Plan 022: one durable receipt per source (the offer's message, else the
  // user's), so a retried dispatch returns the task it already created instead
  // of planning a second one. The text check above still covers two different
  // messages that ask for the same thing.
  const idempotencyKey = opts.offerMessageId ? `chat-offer:${opts.offerMessageId}` : `chat:${args.userMessageId}`;
  try {
    const taskId = await ctx.runMutation(api.tasks.createFromCommand, {
      projectId: args.projectId,
      command: opts.command,
      title: opts.title,
      conversationId: args.conversationId,
      ...(opts.conversationContext === false ? { conversationContext: false } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...(assignees.length ? { assignedAgentIds: assignees.map((a) => a._id) } : {}),
      routingHint: opts.hint,
      idempotencyKey,
      // Marks the offer used: its button shows "Task created".
      ...(opts.offerMessageId ? { offerMessageId: opts.offerMessageId } : {}),
    });
    // The CTO is the pool's planner, not an assignee: read it through the one
    // role resolver, so a CTO stored as "Orchestrator"/"Planner" is hidden too.
    await ctx.runMutation(internal.chatContext.insertSystemLine, {
      ...scope,
      taskId,
      content: "Task created · planning",
      card: {
        kind: "assignment",
        data: {
          taskId: String(taskId),
          title: opts.title,
          assignees: assignees
            .filter((a) => !isCtoRole(a.role))
            .map((a) => ({ agentId: String(a._id), name: a.name, role: a.role })),
          assignedBy: "System",
        },
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown error";
    console.error("Chat task creation failed:", message);
    // Never pretend execution is running.
    await ctx.runMutation(internal.chatContext.insertSystemLine, { ...scope, content: `Task not created: ${message}. ${opts.failureHint}` });
  }
}

/**
 * Explicit dispatch: "/task …" or "kerjakan …" creates the task row and skips
 * the chat loop. Owners: the user's @mentions, else the routed topic owner
 * (lib/chat/taskAssignees.ts, no Backend default). "kerjakan itu" after an
 * offer (`offer` set) keeps that offer's assignee and hint.
 */
export async function dispatchTaskFromChat(
  ctx: ActionCtx,
  args: ChatTaskArgs,
  opts: {
    text: string;
    team: ChatAgent[];
    orchestrator: ChatAgent | null;
    title?: string;
    conversationContext?: boolean;
    /** The one validated classifier result for this turn; no keyword fallback. */
    routing?: RoutingClassification | null;
    offer?: { assigneeAgentId?: string; hint?: RoutingHint } | null;
    /**
     * The roles the user (or the CTO's handoff) named, in order. Two or more
     * ride on the task's routing hint, so the plan chains them instead of
     * running them together.
     */
    orderedRoles?: string[];
  }
): Promise<void> {
  const { text, team, orchestrator } = opts;
  // Safety: a request aimed at paths outside the repository is never turned
  // into a task (the worker would only refuse it after planning and approvals).
  const outsidePath = targetsOutsideRepo(text);
  if (outsidePath) {
    await ctx.runMutation(internal.chatContext.insertSystemLine, {
      projectId: args.projectId,
      conversationId: args.conversationId,
      replyToMessageId: args.userMessageId,
      content: outsideRepoReply(text, outsidePath),
    });
    return;
  }
  const picked = (args.preferredAgentIds ?? [])
    .map((id) => team.find((a) => a._id === String(id)))
    .filter((a): a is ChatAgent => Boolean(a) && a!._id !== orchestrator?._id);
  // A task is work by construction: the request got here through the Create task
  // button, a go reply or the LLM's task intent. So a read-only @mention is
  // redirected to a writer; no change-verb classifier decides that (plan 021).
  const workShaped = true;
  const routedOwnersFromClassifier = routedOwners(opts.routing, team);
  const writerTeam = [...routedOwnersFromClassifier.owners, ...team].filter(
    (agent, index, all) => all.findIndex((row) => row._id === agent._id) === index
  );
  const { mentioned, redirected } = writerForMentioned(picked, writerTeam, workShaped);
  if (redirected) {
    await ctx.runMutation(internal.chatContext.insertSystemLine, {
      projectId: args.projectId,
      conversationId: args.conversationId,
      replyToMessageId: args.userMessageId,
      content: `${roleLabel(redirected.role)} will handle this request: the selected recipient cannot write files.`,
    });
  }
  const routed = opts.offer || mentioned.length ? undefined : routedOwnersFromClassifier;
  const baseHint = opts.offer?.hint ?? hintForCommand(text, team, { mentioned, ...(routed ? { routed } : {}) });
  // A named order of two or more roles is the user's own sequencing: it rides
  // on the hint so the planner chains one subtask per role.
  const hint: RoutingHint =
    opts.orderedRoles && opts.orderedRoles.length > 1
      ? { ...baseHint, orderedRoles: opts.orderedRoles }
      : baseHint;
  const assignees = resolveTaskAssignees({
    team,
    mentionedIds: mentioned.map((a) => a._id),
    offerAssigneeId: opts.offer?.assigneeAgentId,
    hint,
    routed: routed?.owners,
  });
  await createChatTask(ctx, args, {
    command: text,
    title: opts.title ?? text.slice(0, 80),
    team,
    assignees,
    hint,
    conversationContext: opts.conversationContext,
    failureHint: "Try again or create it manually.",
  });
}

/**
 * A bare go reply ("gas", "lanjut") right after a reply that offered Create
 * task starts that offered task: the same command, pool and hint as clicking
 * the button (apps/web ChatPanel createTaskFromMessage).
 */
export async function startOfferedTask(
  ctx: ActionCtx,
  args: ChatTaskArgs,
  opts: { offer: StartOffer; team: ChatAgent[]; orchestrator: ChatAgent | null; routing?: RoutingClassification | null }
): Promise<void> {
  const { offer, team } = opts;
  // The offer already carries the server-resolved assignee: never parse
  // @tokens out of the reply text.
  const mentioned = offer.assigneeAgentId
    ? team.filter((a) => String(a._id) === String(offer.assigneeAgentId))
    : [];
  // A go reply reuses the saved offer hint/assignee; it never re-derives an owner from words.
  // A legacy offer (pre-O3, no stored hint) takes the classifier's route for this turn instead.
  const hint =
    offer.hint ??
    hintForCommand(offer.command, team, opts.routing ? { routed: routedOwners(opts.routing, team) } : {});
  const assignees = resolveTaskAssignees({
    team,
    mentionedIds: mentioned.map((a) => a._id),
    offerAssigneeId: opts.offer?.assigneeAgentId,
    hint,
  });
  await createChatTask(ctx, args, {
    command: offer.command,
    title: offer.title ?? offer.command.split("\n")[0].slice(0, 80),
    team,
    assignees,
    hint,
    // Built from the offer and the request it answered: no other turns.
    conversationContext: false,
    ...(offer.messageId ? { offerMessageId: offer.messageId } : {}),
    failureHint: "Use the Create task button instead.",
  });
}
