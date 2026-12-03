"use node";

import type { ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import { TASK_INPUT_REFUSAL_COPY, type TaskInputRefusal } from "../taskInputGuard";
import {
  hasAskShape,
  isPastedContent,
  targetsOutsideRepo,
  type ChatTaskOffer,
  type IntentResult,
  type IntentRoutingContext,
} from "./intent";
import { detectChatRunCommands } from "./runRequest";
import type { PoolConnectionPayload } from "../llmResolver";
import type { PermissionMode } from "../permissionModes";
import { classifyIntent } from "./classify";
import { ROLE_KEYS } from "../roles";
import type { ChatAgent } from "./team";
import {
  completeWithAgent,
  type ChatLlmConfig,
  type CompleteResult,
} from "./llm";
import {
  echoedRequest,
  parseStructuredReply,
  type StructuredReply,
} from "./handoff";
import { TERMINAL_TASK_STATUSES, outsideRepoReply } from "./startTask";
import { buildTaskStatusLine } from "./owner";
import { readRepoSnapshot } from "./repoSnapshot";
import type { RepoEvidence } from "./refCheck";
import type { SkillLoader } from "../skillRuntime";
import { STRUCTURED_REPLY_SYSTEM, buildStructuredReplyPrompt } from "../prompts/chat";

export type ChatContextData = {
  agents: ChatAgent[];
  team?: ChatAgent[];
  projectName: string;
  history: { authorType: string; content: string; agentId?: string; voice?: string; messageId?: Id<"messages">; taskOffer?: ChatTaskOffer }[];
  contextSummary?: string;
  activeTask?: { title: string; status: string } | null;
  goal?: string;
  llmProviders?: PoolConnectionPayload[];
  autoCreateChatTasks?: boolean;
};

/** A chat turn as scheduled: a personal chat has no projectId (plan 039). */
export type ChatTurnArgs = Omit<ReplyArgs, "projectId"> & { projectId?: Id<"projects"> };

export const NO_AREAS = { frontend: false, backend: false, testing: false, security: false } as const;
export type ReplyArgs = {
  projectId: Id<"projects">;
  conversationId?: Id<"conversations">;
  preferredAgentIds?: Id<"agents">[];
  userMessageId: Id<"messages">;
  /** Plan 020: permission mode for the task this message may dispatch. */
  permissionMode?: PermissionMode;
  preferredModelRowId?: Id<"llmModels">; // Plan 055: composer's model pick (absent = Auto)
};

/** Append one reasoning chunk to the reply's trace. */
export function joinTrace(trace: string, next: string | undefined): string {
  const add = (next ?? "").trim();
  if (!add) return trace;
  return trace ? `${trace}\n\n${add}` : add;
}


/** Repo snapshot for grounding, or null (best-effort, never throws). */
export async function loadRepoSnapshot(ctx: ActionCtx, projectId: Id<"projects">): Promise<string | null> {
  try {
    const projectPath = await ctx.runQuery(internal.chatContext.getProjectPath, { projectId });
    const workspacePath = (projectPath as { workspacePath?: string } | null)?.workspacePath;
    if (!workspacePath) return null;
    return (await readRepoSnapshot(workspacePath)) || null;
  } catch {
    return null;
  }
}

/**
 * Plan 016: LLM Intent Classifier with structured output. Deterministic
 * shapes are a fast path; the classifier decides the ambiguous rest and
 * fails closed to `ask`.
 *
 * The result is a SUGGESTION that shapes the reply only: `task` means "this
 * looks like a work request", so the CTO answers with a short plan and the
 * Create task button. It never dispatches — a task starts only from the
 * button, an explicit command (explicitTaskCommand) or a go reply to a CTO
 * offer (the classifier's goAhead + findOfferedTask).
 */
export async function resolveIntent(
  ctx: ActionCtx,
  projectId: Id<"projects">,
  text: string,
  optionPick: boolean,
  config: ChatLlmConfig,
  routing: {
    team: ChatAgent[];
    history: ChatContextData["history"];
    contextSummary?: string | null;
  }
): Promise<IntentResult> {
  // The LLM decides WHAT the message is. These shapes are deterministic guards
  // on top of it (an explicit "do not create a task", a question/advice/
  // confirmation shape, a paste, an option pick, a run command); no change-verb
  // word list short-circuits the classifier (plan 021).
  const fastIsAsk = hasAskShape(text);
  // Active task for router context: read the project's running/queued task.
  let activeTaskForRouter: { title: string; status: string } | null = null;
  try {
    const rows = await ctx.runQuery(internal.chatContext.getActiveTask, { projectId });
    if (rows) activeTaskForRouter = rows;
  } catch {
    /* best-effort */
  }
  // A pick answers the options the team offered for work the user asked for:
  // the chosen option is the work, so its task starts from the CTO's reply
  // (the brief) — never from a second confirmation on the Create task button.
  if (optionPick) {
    return {
      intent: "task",
      subtype: "implementation",
      requiresWorkspace: true,
      requiresExecution: true,
      // The user is already picking: never offer the alternatives again.
      wantsOptions: false,
      areas: NO_AREAS,
      goAhead: false,
      confidence: 1,
      reasoning: "option pick: the chosen option is the work to start",
    };
  }
  // Pasted or relayed text ("kata AI Agent saya …") is discussion material,
  // not a request: answer it, never propose a plan for it.
  if (isPastedContent(text)) {
    return {
      intent: "ask",
      subtype: "explanation",
      requiresWorkspace: false,
      requiresExecution: false,
      wantsOptions: false,
      areas: NO_AREAS,
      goAhead: false,
      confidence: 1,
      reasoning: "pasted or relayed content",
    };
  }
  // "tolong jalankan tes" / "bisa run npm test?" is work, not a question: the
  // CTO offers Create task. (A leading "jalankan …" order never reaches here;
  // explicitTaskCommand already dispatched it.)
  if (detectChatRunCommands(text)) {
    return {
      intent: "task",
      subtype: "testing",
      requiresWorkspace: true,
      requiresExecution: true,
      wantsOptions: false,
      areas: { ...NO_AREAS, testing: true },
      goAhead: false,
      confidence: 1,
      reasoning: "run-command request (suggestion only; Create task starts it)",
    };
  }
  const routingCtx = {
    roles: ROLE_KEYS as unknown as IntentRoutingContext["roles"],
    team: routing.team,
    historyLines: routing.history.slice(-6).map((row) => `${row.authorType === "user" ? "User" : "Agent"}: ${row.content.slice(0, 300)}`),
    contextSummary: routing.contextSummary,
  };
  const classified = await classifyIntent(text, config, activeTaskForRouter, routingCtx);
  if (fastIsAsk) {
    const ask: IntentResult = {
      intent: "ask",
      subtype: classified?.subtype ?? "explanation",
      requiresWorkspace: false,
      requiresExecution: false,
      wantsOptions: classified?.wantsOptions ?? false,
      areas: classified?.areas ?? NO_AREAS,
      goAhead: classified?.goAhead ?? false,
      confidence: 1,
      reasoning: "deterministic question shape",
    };
    return classified?.owner ? { ...classified, ...ask, owner: classified.owner } : ask;
  }
  return (
    classified ??
    ({
      intent: "ask",
      subtype: "explanation",
      requiresWorkspace: false,
      requiresExecution: false,
      wantsOptions: false,
      areas: NO_AREAS,
      goAhead: false,
      confidence: 0.5,
      reasoning: "classifier unavailable; safe ask fallback",
    } as IntentResult)
  );
}

/**
 * Lifecycle intents act on the active task instead of chatting. Returns
 * true when the intent was handled; false falls through to chat.
 */
export async function handleLifecycleIntent(
  ctx: ActionCtx,
  args: ReplyArgs,
  intent: IntentResult,
  text: string
): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api: apiRef } = await import("../../_generated/api") as any;
  const activeId = await ctx.runQuery(internal.chatContext.getActiveTaskId, { projectId: args.projectId });
  const activeTask = activeId ? await ctx.runQuery(apiRef.tasks.get, { taskId: activeId as never }) : null;
  const terminal = TERMINAL_TASK_STATUSES.includes(activeTask?.status ?? "");
  if (intent.intent === "cancel" && activeTask && !terminal) {
    await ctx.runMutation(apiRef.tasks.cancel, { taskId: activeId as never });
    return true;
  }
  if (intent.intent === "continue" && activeTask) {
    // The input guard may refuse (approval pending, task finished…): say
    // why in the chat instead of pretending the steer landed.
    const res = (await ctx.runMutation(apiRef.tasks.steerTask, { taskId: activeId as never, instruction: text })) as {
      applied: boolean;
      reason?: string;
    };
    if (!res.applied && res.reason && res.reason in TASK_INPUT_REFUSAL_COPY) {
      await ctx.runMutation(internal.chatContext.insertAgentMessage, {
        projectId: args.projectId,
        conversationId: args.conversationId,
        content: TASK_INPUT_REFUSAL_COPY[res.reason as TaskInputRefusal],
        replyToMessageId: args.userMessageId,
      });
    }
    return true;
  }
  if (intent.intent === "status") {
    await ctx.runMutation(internal.chatContext.insertSystemLine, {
      projectId: args.projectId,
      conversationId: args.conversationId,
      content: activeTask ? `Task "${activeTask.title}" is ${activeTask.status}.` : "No tasks are currently running or queued.",
      replyToMessageId: args.userMessageId,
    });
    return true;
  }
  if (intent.intent === "approve" || intent.intent === "reject") {
    const pending = await ctx.runQuery(apiRef.approvals.listPendingAll, {});
    const target = (pending as any[]).find((a) => a.status === "pending" && a.projectId === args.projectId);
    if (target) {
      if (intent.intent === "approve") {
        await ctx.runMutation(apiRef.approvals.approve, { approvalId: target._id });
      } else {
        await ctx.runMutation(apiRef.approvals.reject, { approvalId: target._id });
      }
      return true;
    }
  }
  return false;
}

/** System's status line from the project's task state (no LLM). */
export async function taskStatusLine(ctx: ActionCtx, projectId: Id<"projects">, team: ChatAgent[]): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api: apiRef } = (await import("../../_generated/api")) as any;
  const tasks = (await ctx.runQuery(apiRef.tasks.listByProject, { projectId, limit: 50 })) as Array<{ title: string; status: string; assignedAgentIds?: string[] }>;
  const nameOf = (id: string) => team.find((a) => String(a._id) === String(id))?.name;
  return buildTaskStatusLine(
    tasks.map((t) => ({ title: t.title, status: t.status, assigneeNames: (t.assignedAgentIds ?? []).map(nameOf).filter((n): n is string => Boolean(n)) }))
  );
}

export type StreamReplyResult = CompleteResult & {
  /** The persisted bubble (absent when it was removed as empty). */
  messageId?: Id<"messages">;
  /** Grounded replies: what the repo tools showed (for the reference check). */
  evidence?: RepoEvidence;
  /** Grounded replies: repo tool calls this reply made (for the shared budget), and whether it ran out of calls, time or result size. */
  toolCalls?: number;
  budgetHit?: boolean;
};

export type StreamReply = (
  agentId: Id<"agents">,
  config: ChatLlmConfig,
  system: string,
  msgs: { role: string; content: string }[],
  opts?: {
    traceNote?: string;
    maxCalls?: number;
    deadline?: number; // turn-wide tool deadline (epoch ms, createRepoToolBudget)
    /** Question about repo code/files: nudge once to read before answering. */
    requireRead?: boolean;
    /** Skill v2: on_demand agent — load_skill runs locally in this action. */
    skillLoader?: SkillLoader;
    /** Activity timeline: the classifier's one-line intent ("Bekerja" line). */
    intentLine?: string;
  },
) => Promise<StreamReplyResult>;


/**
 * One schema-validated JSON call for a CTO/Lead reply. Invalid output, or a
 * handoff that merely echoes the user's request, gets exactly one retry; then
 * the reply stands with no handoff. There is no text-parsing fallback.
 */
export async function requestStructuredReply(input: {
  reply: string;
  userRequest: string;
  roles: readonly string[];
  config: ChatLlmConfig;
}): Promise<StructuredReply | null> {
  let correction = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await completeWithAgent(
      STRUCTURED_REPLY_SYSTEM,
      [{ role: "user", content: buildStructuredReplyPrompt(input) + correction }],
      input.config
    )
      .then((result) => result.content)
      .catch(() => "");
    const parsed = parseStructuredReply(raw);
    if (parsed && !parsed.handoff.some((entry) => echoedRequest(entry.instruction, input.userRequest))) return parsed;
    correction = parsed
      ? "\nThe previous handoff instruction copied the user's request. Rewrite it as a short order to that teammate: one action, the deliverable, and what to report."
      : "\nThe previous output was not a valid JSON object. Output only the JSON object.";
  }
  return null;
}

/**
 * Explicit task from an ATTACHED personal chat (plan 039 D5): the task is
 * created in the conversation's project with this conversation as its
 * source, and the assignment card is posted without projectId (D1). No CTO
 * assignment round: the chat is one agent; the planner picks owners.
 */
export async function startPersonalTask(
  ctx: ActionCtx,
  opts: {
    projectId: Id<"projects">;
    conversationId: Id<"conversations">;
    userMessageId: Id<"messages">;
    agent: ChatAgent;
    command: string;
    title?: string;
    fromOffer: boolean;
    /** The reply whose offer this is (marked used on create). */
    offerMessageId?: Id<"messages">;
  }
): Promise<void> {
  const { agent } = opts;
  const outsidePath = targetsOutsideRepo(opts.command);
  if (outsidePath) {
    await ctx.runMutation(internal.chatContext.insertAgentMessage, {
      agentId: agent._id as any,
      conversationId: opts.conversationId,
      replyToMessageId: opts.userMessageId,
      content: outsideRepoReply(opts.command, outsidePath),
    });
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api } = (await import("../../_generated/api")) as any;
  const existing = (await ctx.runQuery(api.tasks.listByProject, { projectId: opts.projectId })) as any[];
  if (existing.some((t: any) => t.command === opts.command && !TERMINAL_TASK_STATUSES.includes(t.status))) return;
  const title = opts.title ?? opts.command.split("\n")[0].slice(0, 80);
  try {
    const taskId = await ctx.runMutation(api.tasks.createFromCommand, {
      projectId: opts.projectId,
      command: opts.command,
      title,
      conversationId: opts.conversationId,
      ...(opts.fromOffer ? { conversationContext: false } : {}),
      ...(opts.offerMessageId ? { offerMessageId: opts.offerMessageId } : {}),
    });
    await ctx.runMutation(internal.chatContext.insertAgentMessage, {
      agentId: agent._id as any,
      conversationId: opts.conversationId,
      replyToMessageId: opts.userMessageId,
      taskId: taskId as any,
      content: "",
      card: {
        kind: "assignment",
        data: { taskId: String(taskId), title, assignees: [], assignedBy: agent.name },
      },
    });
  } catch (e: any) {
    await ctx.runMutation(internal.chatContext.insertAgentMessage, {
      agentId: agent._id as any,
      conversationId: opts.conversationId,
      content: `I couldn't create the task (${e?.message ?? "unknown error"}).`,
      replyToMessageId: opts.userMessageId,
    });
  }
}
