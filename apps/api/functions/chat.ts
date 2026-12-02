"use node";

/**
 * Chat actions (public `getRepoSnapshot`, internal `replyToChat`). The
 * decision logic lives in pure helpers under `lib/chat/` and the prompt
 * text in `lib/prompts/chat.ts`; this module wires them to FharaRuntime:
 *
 *   lib/chat/intent.ts       deterministic intent shapes + classifier parser
 *   lib/chat/classify.ts     LLM intent classifier + ASK responder chooser
 *   lib/chat/team.ts         responder / mention / assignee selection
 *   lib/chat/llm.ts          streaming LLM client + provider-pool config
 *   lib/chat/strip.ts        tool-call markup stripping
 *   lib/chat/repoSnapshot.ts read-only workspace snapshot
 */

import { action, internalAction, type ActionCtx } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import type { Id } from "@fhara/runtime/data";
import { internal } from "@fhara/runtime/api";
import type { PoolConnectionPayload } from "./lib/llmResolver";
import { permissionModeValidator, type PermissionMode } from "./lib/permissionModes";
import { TASK_INPUT_REFUSAL_COPY, type TaskInputRefusal } from "./lib/taskInputGuard";
import {
  GREETING,
  explicitTaskCommand,
  findOfferedTask,
  composeOfferedTask,
  commandNeedsChatContext,
  hasAskShape,
  isPastedContent,
  isOptionPick as isOptionPickText,
  isOptionPickIntent,
  isSelfReviewRequest,
  previousReplyOf,
  targetsOutsideRepo,
  type ChatTaskOffer,
  type IntentResult,
  type IntentRoutingContext,
} from "./lib/chat/intent";
import { classifyIntent } from "./lib/chat/classify";
import { type EchoContext, streamEchoSafe, stripLeadingEcho } from "./lib/chat/echo";
import { ROLE_KEYS, ROLES, isCodeWritingRole, isCtoRole, resolveRoleKey, roleLabel, rolePermissionsFor } from "./lib/roles";
import { chatPreRouteAllowed, mentionsCode, routedAnswerSubtype, systemRoutingLine } from "./lib/chat/dispatch";
import { buildTaskStatusLine, resolveChatOwner, type ChatOwner } from "./lib/chat/owner";
import { mentionTargets } from "./lib/chat/mentions";
import { detectChatRunCommands } from "./lib/chat/runRequest";
import {
  pickConversationalAgent,
  pickGreetingResponders,
  verificationResponder,
  type ChatAgent,
} from "./lib/chat/team";
import {
  echoedRequest,
  MAX_HANDOFFS,
  parseStructuredReply,
  resolveHandoffTargets,
  unmatchedHandoffRoles,
  type StructuredReply,
} from "./lib/chat/handoff";
import { actionableRouting, type RoutingClassification } from "./lib/chat/routingClassification";
import { TERMINAL_TASK_STATUSES, dispatchTaskFromChat, outsideRepoReply, startOfferedTask } from "./lib/chat/startTask";
import { routedOwners } from "./lib/chat/taskAssignees";
import { shouldAutoCreateTask, threadHoldsWork } from "./lib/chat/autoTask";
import {
  cheapestChatConfig,
  completeWithAgent,
  resolveConfigFromProviders,
  type ChatLlmConfig,
  type CompleteResult,
} from "./lib/chat/llm";
import { stripToolCallMarkup, stripOptionsReoffer } from "./lib/chat/strip";
import { replyEchoKey } from "./lib/chat/replyEcho";
import { offerForReply, planWriteOffer } from "./lib/chat/writeOffer";
import { firstReasoningSentence, intentLineFor, stripInternalPhrasing, toolStepFor } from "./lib/chat/activity";
import { completeWithSnapshot, type ChatSnapshotScope } from "./lib/chat/snapshot";
import { readRepoSnapshot } from "./lib/chat/repoSnapshot";
import { quoteContextLine, quotedResponderId } from "./lib/chat/quote";
import { runDurableReply } from "./lib/chat/replyRun";
import { chatFailureText, historyBefore, isContinueRequest, keptPartial } from "./lib/chat/continueReply";
import { TRUNCATED_CUT_OFF, keepCutReply, runContinueTurn } from "./lib/chat/continueTurn";
import { personalNoTaskReply, type ChatScope } from "./lib/conversationShape";
import {
  MAX_REPO_TOOL_CALLS,
  createRepoToolBudget,
  describeRepoToolCall,
  runRepoToolLoop,
} from "./lib/chat/repoTools";
import type { SkillLoader } from "./lib/skillRuntime";
import { chatLocalTools, chatSkillLoader, pastWorkRunner } from "./lib/chat/localTools";
import {
  NO_TOOLS_RETRY_LINE,
  hasToolCallText,
  noToolsFallback,
  resolveNoToolsReply,
  streamVisibleText,
  toolBudgetFallback,
  noAnswerFallback,
} from "./lib/chat/toolCallText";
import { EMPTY_EVIDENCE, collectRepoEvidence, findUnquotedRefs, findUnverifiedOrphanClaims, findUnverifiedRefs, type RepoEvidence } from "./lib/chat/refCheck";
import {
  OPTIONS_GUIDANCE,
  buildAnswerGuidance,
  buildReplyFormatGuidance,
  buildChatPersonaLines,
  buildChatMessages,
  buildTurnContextSection,
  buildGreetingSystem,
  buildGroundingGuidance,
  buildHandoffGuidance,
  buildHandoffNotice,
  buildPersonalChatSystem,
  buildPlanningGuidance,
  buildRoutedOwnerNotice,
  buildRepoToolProtocol,
  buildSkillToolProtocol,
  buildSelfReviewGuidance,
  buildStructuredReplyPrompt,
  STRUCTURED_REPLY_SYSTEM,
} from "./lib/prompts/chat";
import {
  callChatLlmViaWorker,
  callRepoToolViaWorker,
  repoToolsAvailability,
  repoToolsOffNote,
  WORKER_UNRESPONSIVE,
} from "./lib/chat/workerBridge";
// Preserve the public surface: repoToolsOffNote used to be exported from here.
export { repoToolsOffNote };


export const getRepoSnapshot = action({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args): Promise<string | null> => {
    // Authorization (core H5): reads files from the project's workspace on
    // the host, so the caller must be allowed to see the project.
    await ctx.runQuery(internal.access.checkProjectAccess, { projectId: args.projectId });
    const project = (await ctx.runQuery(internal.chatContext.getProjectPath, {
      projectId: args.projectId,
    })) as { workspacePath: string } | null;
    if (!project?.workspacePath) return null;
    return (await readRepoSnapshot(project.workspacePath)) || null;
  },
});

type ChatContextData = {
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
type ChatTurnArgs = Omit<ReplyArgs, "projectId"> & { projectId?: Id<"projects"> };

/** A reply with a choice block must stay alone until the user picks. */
const OPTIONS_BLOCK = /\[options\]/i;

/** Tool result when a personal chat with no project is asked for repo tools. */
const NO_PROJECT_TOOL_TEXT = "No project is attached to this chat, so there is no repository to read.";

/** The classifier said nothing about these parts of the project. */
const NO_AREAS = { frontend: false, backend: false, testing: false, security: false } as const;

type ReplyArgs = {
  projectId: Id<"projects">;
  conversationId?: Id<"conversations">;
  preferredAgentIds?: Id<"agents">[];
  userMessageId: Id<"messages">;
  /** Plan 020: permission mode for the task this message may dispatch. */
  permissionMode?: PermissionMode;
  preferredModelRowId?: Id<"llmModels">; // Plan 055: composer's model pick (absent = Auto)
};

/** Append one reasoning chunk to the reply's trace. */
function joinTrace(trace: string, next: string | undefined): string {
  const add = (next ?? "").trim();
  if (!add) return trace;
  return trace ? `${trace}\n\n${add}` : add;
}


/** Repo snapshot for grounding, or null (best-effort, never throws). */
async function loadRepoSnapshot(ctx: ActionCtx, projectId: Id<"projects">): Promise<string | null> {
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
async function resolveIntent(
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
async function handleLifecycleIntent(
  ctx: ActionCtx,
  args: ReplyArgs,
  intent: IntentResult,
  text: string
): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api: apiRef } = await import("@fhara/runtime/api") as any;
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
async function taskStatusLine(ctx: ActionCtx, projectId: Id<"projects">, team: ChatAgent[]): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazy import of the generated api (avoids an import cycle)
  const { api: apiRef } = (await import("@fhara/runtime/api")) as any;
  const tasks = (await ctx.runQuery(apiRef.tasks.listByProject, { projectId, limit: 50 })) as Array<{ title: string; status: string; assignedAgentIds?: string[] }>;
  const nameOf = (id: string) => team.find((a) => String(a._id) === String(id))?.name;
  return buildTaskStatusLine(
    tasks.map((t) => ({ title: t.title, status: t.status, assigneeNames: (t.assignedAgentIds ?? []).map(nameOf).filter((n): n is string => Boolean(n)) }))
  );
}

type StreamReplyResult = CompleteResult & {
  /** The persisted bubble (absent when it was removed as empty). */
  messageId?: Id<"messages">;
  /** Grounded replies: what the repo tools showed (for the reference check). */
  evidence?: RepoEvidence;
  /** Grounded replies: repo tool calls this reply made (for the shared budget), and whether it ran out of calls, time or result size. */
  toolCalls?: number;
  budgetHit?: boolean;
};

type StreamReply = (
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
async function requestStructuredReply(input: {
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
async function startPersonalTask(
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
  const { api } = (await import("@fhara/runtime/api")) as any;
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

export const replyToChat = internalAction({
  args: {
    // Optional since plan 039: the reply derives its scope from the
    // conversation row (getChatScope); a personal chat has no project.
    projectId: v.optional(v.id("projects")),
    conversationId: v.optional(v.id("conversations")),
    preferredAgentIds: v.optional(v.array(v.id("agents"))),
    userMessageId: v.id("messages"),
    permissionMode: v.optional(permissionModeValidator),
    preferredModelRowId: v.optional(v.id("llmModels")), // Plan 055: composer's model pick (absent = Auto)
  },
  handler: async (ctx, rawArgs) => {
    // Durable reply + Stop (lib/chat/replyRun.ts): claim, run, settle; a user Stop aborts the run's LLM calls.
    await runDurableReply(ctx, rawArgs.userMessageId, async () => {
      const scope = await ctx.runQuery(internal.chatContext.getChatScope, {
        userMessageId: rawArgs.userMessageId,
        ...(rawArgs.conversationId ? { conversationId: rawArgs.conversationId } : {}),
      });
      if (!scope) throw new Error("This message no longer exists");
      if (scope.kind !== "personal" && !scope.projectId) throw new Error("Conversation has no project");
      // The project comes from the conversation row (rule PC-S1), never
      // from the scheduler argument alone.
      await answerChat(ctx, rawArgs, scope);
    });
  },
});

/**
 * One chat turn: route, stream and persist the replies to `rawArgs.userMessageId`.
 * (Body kept at its original indentation to keep the durable-reply diff small.)
 */
async function answerChat(ctx: ActionCtx, rawArgs: ChatTurnArgs, scope: ChatScope): Promise<void> {

    // Plan 039 (rule PC-S1): one scope, read from the conversation row. A personal chat answers with its own agent
    // only, writes its messages without projectId (D1) and gets project features only once a project is attached
    // (scopeProjectId). There is no default project.
    const personal = scope.kind === "personal";
    const scopeProjectId: Id<"projects"> | null = scope.projectId;
    // The OpenCode driver runs only on the worker bridge, which is keyed by
    // projectId. Without a project scope the pick is unservable — ignore it
    // and resolve the HTTP pool / env config instead.
    const resolveOpts = { excludeOpencode: !scopeProjectId };
    const messageProjectId = personal ? undefined : (scopeProjectId ?? undefined);
    const msgScope = messageProjectId ? { projectId: messageProjectId } : {};
    const requireProjectId = (): Id<"projects"> => {
      if (!scopeProjectId) throw new Error("No project is attached to this chat");
      return scopeProjectId;
    };

    // Reply quote: replying to a teammate's message (no @mention) routes the answer to that teammate, as if the user
    // had @mentioned it (the CTO included, O3). The user's own messages route as usual; either way the quoted text rides
    // into the context below.
    const quoteInfo = await ctx.runQuery(internal.chatContext.getQuoteForReply, {
      userMessageId: rawArgs.userMessageId,
    });
    // A personal chat has one responder whatever is quoted.
    const quotedResponder = !personal && quoteInfo ? quotedResponderId(quoteInfo.quote, quoteInfo.userMentionCount) : null;
    const args: ChatTurnArgs = quotedResponder
      ? { ...rawArgs, preferredAgentIds: [quotedResponder as Id<"agents">] }
      : rawArgs;

    const personalConversationId = args.conversationId;
    if (personal && !personalConversationId) throw new Error("A personal chat reply needs its conversation");
    // Plan 055: the composer's model pick leads every chain this turn builds; the global list follows (absent = Auto).
    const modelPrefs = args.preferredModelRowId ? { preferredModelRowId: String(args.preferredModelRowId) } : undefined;
    const data = (personal && personalConversationId
      ? await ctx.runQuery(internal.chatContext.getPersonalContext, {
          conversationId: personalConversationId,
          userMessageId: args.userMessageId,
        })
      : await ctx.runQuery(internal.chatContext.getContext, {
          projectId: requireProjectId(),
          conversationId: args.conversationId,
          preferredAgentIds: args.preferredAgentIds,
          userMessageId: args.userMessageId,
        })) as ChatContextData;

    const { agents, team: teamAgents, projectName, history, llmProviders } = data;
    // Plan 043: consume a steer sent while this reply was queued or running.
    // It is injected into the latest user message for every agent answering
    // this turn; the stored history is never rewritten.
    const steerText = await ctx.runMutation(internal.chatReplies.takeSteer, { userMessageId: args.userMessageId });
    const steeredHistory = steerText
      ? (() => {
          let lastUser = -1;
          for (let i = history.length - 1; i >= 0; i -= 1) {
            if (history[i].authorType === "user") {
              lastUser = i;
              break;
            }
          }
          if (lastUser < 0) return history;
          return history.map((row, i) =>
            i === lastUser
              ? { ...row, content: `${row.content}\n\nAdditional instruction sent during this turn: ${steerText}` }
              : row,
          );
        })()
      : history;
    const globalConfig = await resolveConfigFromProviders(llmProviders, modelPrefs, resolveOpts);

    // Repo snapshot (read-only, workspace-confined) so structural chat questions ("how is this repo structured?") can
    // be answered from evidence instead of guesses. No project (personal chat not attached): no snapshot, no workspace
    // read.
    const repoSnapshot = scopeProjectId ? await loadRepoSnapshot(ctx, scopeProjectId) : null;

    if (agents.length === 0) {
      await ctx.runMutation(internal.chatContext.insertAgentMessage, {
        ...msgScope,
        conversationId: args.conversationId,
        content: personal
          ? "This agent is disabled or retired, so it can't reply here."
          : "No enabled agents are participating in this conversation. Add agents to the project team and select them for chat.",
        replyToMessageId: args.userMessageId,
      });
      return;
    }

    // Prompt shape: the history goes in as real chat messages with the user's latest message LAST (buildChatMessages);
    // the compacted summary, the quoted message and teammates' replies from this turn go in a system section
    // (buildTurnContextSection). The latest message is never followed by anything, so a pasted multi-line request is
    // what gets answered (night e2e A5).
    const agentNameOf = (id: string | undefined) =>
      [...agents, ...(teamAgents ?? [])].find((a) => String(a._id) === String(id ?? ""))?.name;
    const messagesFor = (agentId: string | undefined) =>
      buildChatMessages(steeredHistory, { selfAgentId: agentId, nameOf: agentNameOf });
    // The quoted message is named so the agent knows what "this"/"ini"
    // refers to, even when it is older than the history window.
    const quoteLine = quoteInfo ? quoteContextLine(quoteInfo.quote) : undefined;
    const turnReplies: Array<{ name: string; content: string }> = [];
    const turnContext = () =>
      buildTurnContextSection({
        summary: data.contextSummary,
        quoteLine,
        turnReplies,
        team: (teamAgents ?? agents).map((a) => ({ name: a.name, role: a.role })),
        activeTask: personal ? undefined : (data.activeTask ?? null),
        goal: personal ? undefined : data.goal,
      });
    // System routing lines posted this turn (kept out of the owner's context).
    const handoffLines: string[] = [];
    // Leading speaker-echo cleanup (lib/chat/echo.ts): what a reply by this
    // agent may have copied, and the speaker labels it would copy it under.
    const echoContextFor = (agentId: string): EchoContext => {
      const everyone = [...agents, ...(teamAgents ?? [])];
      const self = everyone.find((a) => String(a._id) === String(agentId));
      return {
        selfNames: self ? [self.name, self.role] : [],
        speakerNames: [
          ...everyone.filter((a) => String(a._id) !== String(agentId)).flatMap((a) => [a.name, a.role]),
          // Every fixed role label too: a personal chat has no teammates in
          // context, yet replies still opened with "CTO:" (live test 4).
          ...ROLE_KEYS.flatMap((k) => [ROLES[k].label, k]),
          "User",
          "You",
        ].filter((n) => !self || (n.toLowerCase() !== self.name.toLowerCase() && n.toLowerCase() !== self.role.toLowerCase())),
        priorMessages: [
          ...handoffLines,
          ...turnReplies.map((r) => r.content),
          ...history.slice(-6).map((row) => row.content ?? ""),
        ],
      };
    };

    // Only an agent whose ROLE is exactly "cto" may act as the orchestrator (legacy "architect" accepted for backward
    // compat). Anchored: an unanchored match also hit "director", "doctor", … Falling back to agents[0] made any
    // selected agent introduce itself as "the orchestrator/planner" while still naming its own role (e.g. "frontend
    // developer ... I'm the orchestrator/planner").
    // O3: the CTO is a teammate that owns architecture and planning, not the
    // chat default. Read from the team (not the conversation's participants)
    // so routing can reach it.
    const team = teamAgents ?? agents;
    const isCtoAgent = (a: ChatAgent) => isCtoRole(a.role);
    const orchestrator = team.find(isCtoAgent) ?? agents.find(isCtoAgent) ?? null;

    // The user's message this run answers (fixed fallback copy follows its language).
    const userText = history[history.length - 1]?.content ?? "";

    // Streaming persist helper: create the agent message row first, then patch content/reasoning as SSE chunks arrive
    // so the UI shows the bubble + "Thinking" trace live. Patches are throttled to avoid a mutation per token.
    //
    // This path has NO tools. A model that emits a tool call anyway (JSON or <longcat_tool_call> markup) never gets it
    // shown: it is held back while streaming, the reply is retried once with an explicit "no tools" line, and a reply
    // that is still a call becomes a short fallback. Context Snapshot scope for one chat LLM call (Inspect context).
    const snapScope = (
      agentId: Id<"agents">,
      messageId: unknown,
      callRole: ChatSnapshotScope["callRole"]
    ): ChatSnapshotScope => ({
      ...(scopeProjectId ? { projectId: scopeProjectId } : {}),
      ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      agentId,
      agentRole: [...agents, ...(teamAgents ?? [])].find((a) => String(a._id) === String(agentId))?.role,
      messageId: messageId as Id<"messages">,
      callRole,
    });
    // Activity timeline: once the model's first reasoning sentence is
    // complete (and clean, in the user's language) it replaces the
    // classifier's intent line. Patched at most once per reply.
    const intentUpgrader = () => {
      let done = false;
      return (reasoning: string): { intentLine?: string } => {
        if (done) return {};
        const line = firstReasoningSentence(reasoning, userText);
        if (!line) return {};
        done = true;
        return { intentLine: line };
      };
    };
    // Plan 060: OpenCode is an HTTP-incompatible row, so chat completions on
    // it run on the worker's CLI through the queue. Anything else keeps the
    // existing streaming path. The check is provider identity, never a model
    // name from a chat message.
    const completeChat = async (
      scope: ChatSnapshotScope,
      agentId: Id<"agents">,
      config: ChatLlmConfig,
      system: string,
      msgs: Array<{ role: string; content: string }>,
      onChunk?: Parameters<typeof completeWithSnapshot>[5]
    ) => {
      if (String(config.provider ?? "").toLowerCase() === "opencode" && scopeProjectId) {
        try {
          return await callChatLlmViaWorker(ctx, scopeProjectId, config, system, msgs);
        } catch (error) {
          const errors: string[] = [error instanceof Error ? error.message : String(error)];
          // A native CLI model can hang or time out. The ordered chain still
          // carries the other candidates: try them before failing the reply.
          for (const fallback of config.fallbacks ?? []) {
            try {
              return String(fallback.provider ?? "").toLowerCase() === "opencode"
                ? await callChatLlmViaWorker(ctx, scopeProjectId, fallback, system, msgs)
                : await completeWithAgent(system, msgs, fallback, onChunk);
            } catch (next) {
              errors.push(next instanceof Error ? next.message : String(next));
            }
          }
          throw new Error(errors.join("; "));
        }
      }
      return completeWithSnapshot(ctx, scope, system, msgs, config, onChunk);
    };

    const streamReplyToAgent: StreamReply = async (agentId, config, system, msgs, opts) => {
      const messageId = await ctx.runMutation(internal.chatContext.createStreamingAgentMessage, {
        ...msgScope,
        agentId: agentId as any,
        conversationId: args.conversationId,
        replyToMessageId: args.userMessageId,
        ...(opts?.intentLine ? { intentLine: opts.intentLine } : {}),
      });
      const upgradeIntent = intentUpgrader();
      const echoCtx = echoContextFor(String(agentId));
      const note = opts?.traceNote ?? "";
      let lastPatchAt = 0;
      // Partial patches run one at a time; the final patch waits for the
      // last one. Fire-and-forget patches could land AFTER the final write
      // and overwrite the full reply with a truncated snapshot.
      let patchChain: Promise<unknown> = Promise.resolve();
      let traceBase = note;
      const onChunk = ({ content: rawContent, reasoning }: { content: string; reasoning: string }) => {
        const content = streamEchoSafe(stripInternalPhrasing(streamVisibleText(rawContent)), echoCtx);
        const liveTrace = joinTrace(traceBase, reasoning);
        const now = Date.now();
        if (now - lastPatchAt < 250 || (!content.trim() && !liveTrace.trim())) return;
        lastPatchAt = now;
        const intentPatch = upgradeIntent(reasoning);
        patchChain = patchChain
          .then(() =>
            ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
              messageId: messageId as any,
              content,
              reasoning: liveTrace || undefined,
              ...intentPatch,
            })
          )
          .catch(() => {});
      };
      let raw: Awaited<ReturnType<typeof completeWithAgent>>;
      let content: string;
      let reasoning: string;
      try {
        raw = await completeChat(snapScope(agentId, messageId, "chat"), agentId, config, system, msgs, onChunk);
        reasoning = joinTrace(note, raw.reasoning);
        if (hasToolCallText(raw.content)) {
          // A tool call with no tools: never shown. Retry once, told plainly.
          traceBase = joinTrace(reasoning, "Reply was a tool call, but this reply has no tools; asked again for a prose answer.");
          lastPatchAt = Date.now();
          patchChain = patchChain
            .then(() =>
              ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
                messageId: messageId as any,
                content: "",
                reasoning: traceBase,
              })
            )
            .catch(() => {});
          const retry = await completeChat(snapScope(agentId, messageId, "chat"), agentId, config, `${system}\n${NO_TOOLS_RETRY_LINE}`, msgs, onChunk);
          content = stripLeadingEcho(stripInternalPhrasing(resolveNoToolsReply(retry.content, userText)), echoCtx);
          reasoning = joinTrace(traceBase, retry.reasoning);
          raw = { ...retry, reasoningDurationMs: raw.reasoningDurationMs + retry.reasoningDurationMs };
        } else {
          content = stripLeadingEcho(stripInternalPhrasing(stripToolCallMarkup(raw.content)), echoCtx);
        }
      } catch (error) {
        // Never leave the bubble animating after a failed call. Text that
        // already arrived is kept, marked cut off, with Continue (continueTurn.ts).
        await patchChain;
        const kept = keptPartial(error, (t) => stripLeadingEcho(stripInternalPhrasing(stripToolCallMarkup(streamVisibleText(t))), echoCtx));
        if (kept) return await keepCutReply(ctx, messageId as any, error, { ...kept, reasoning: joinTrace(traceBase, kept.reasoning) });
        await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
          messageId: messageId as any,
          streaming: false,
        });
        await ctx.runMutation(internal.chatContext.removeEmptyAgentMessage, { messageId: messageId as any });
        throw error;
      }
      await patchChain;
      const result: StreamReplyResult = { ...raw, content, reasoning, messageId: messageId as any };
      await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
        messageId: messageId as any,
        content: result.content,
        reasoning: result.reasoning || undefined,
        reasoningDurationMs: result.reasoningDurationMs || undefined,
        model: String(raw.servedBy?.model ?? config.model ?? "") || undefined,
        modelProvider: String(raw.servedBy?.provider ?? config.provider ?? "") || undefined,
        streaming: false,
        ...(raw.truncated && result.content.trim() ? { cutOff: TRUNCATED_CUT_OFF } : {}),
      });
      // A reply that produced only reasoning (e.g. the model ran out of
      // tokens while thinking) would render as an empty bubble.
      if (!result.content.trim()) {
        await ctx.runMutation(internal.chatContext.removeEmptyAgentMessage, { messageId: messageId as any });
        result.messageId = undefined;
      }
      return result;
    };

    // Once a repo tool call goes unclaimed, no live worker serves the queue:
    // every later call in this chat turn (any agent) fails at once, and the
    // agents still to answer get no tools.
    let workerGone = false;

    // Grounded reply (an agent with repo tools — the CTO, a handoff teammate or an @mentioned agent): the same
    // streaming bubble, but each LLM step may be a tool call instead of the answer. Tool-call text is never shown
    // (several calls in one step: the first runs, the rest is discarded); the trace notes each check, and the files
    // read are stored as `checkedFiles` for the quiet "Checked: …" line.
    const streamGroundedReply: StreamReply = async (agentId, config, system, msgs, opts) => {
      const messageId = await ctx.runMutation(internal.chatContext.createStreamingAgentMessage, {
        ...msgScope,
        agentId: agentId as any,
        conversationId: args.conversationId,
        replyToMessageId: args.userMessageId,
        ...(opts?.intentLine ? { intentLine: opts.intentLine } : {}),
      });
      const upgradeIntent = intentUpgrader();
      const echoCtx = echoContextFor(String(agentId));
      const startedAt = Date.now();
      let trace = opts?.traceNote ?? "";
      let lastPatchAt = 0;
      let patchChain: Promise<unknown> = Promise.resolve();
      const patch = (fields: { content?: string; reasoning?: string; intentLine?: string }) => {
        patchChain = patchChain
          .then(() =>
            ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, { messageId: messageId as any, ...fields })
          )
          .catch(() => {});
      };
      let loop: Awaited<ReturnType<typeof runRepoToolLoop>>;
      let lastTruncated = false;
      try {
        const skillLoader = opts?.skillLoader;
        loop = await runRepoToolLoop({
          messages: msgs,
          maxCalls: opts?.maxCalls ?? MAX_REPO_TOOL_CALLS,
          requireRead: opts?.requireRead, deadline: opts?.deadline,
          // Local tools (not the worker queue): the agent's own skills, and past work of this chat's project (D11).
          ...chatLocalTools({ skillLoader, pastWork: scopeProjectId ? pastWorkRunner(ctx, scopeProjectId) : null }),
          step: async (stepMsgs) => {
            const raw = await completeChat(snapScope(agentId, messageId, "chat_tool_step"), agentId, config, system, stepMsgs, ({ content: rawContent, reasoning }) => {
              const now = Date.now();
              if (now - lastPatchAt < 250) return;
              const content = streamEchoSafe(stripInternalPhrasing(streamVisibleText(rawContent)), echoCtx);
              const liveTrace = joinTrace(trace, reasoning);
              if (!content.trim() && !liveTrace.trim()) return;
              lastPatchAt = now;
              patch({ content, reasoning: liveTrace || undefined, ...upgradeIntent(reasoning) });
            });
            trace = joinTrace(trace, raw.reasoning);
            lastTruncated = raw.truncated === true;
            return { content: raw.content };
          },
          callTool: async (call) => {
            if (workerGone) return { ok: false, text: WORKER_UNRESPONSIVE };
            // Never a repo call without a project (no worker-root fallback).
            if (!scopeProjectId) return { ok: false, text: NO_PROJECT_TOOL_TEXT };
            const result = await callRepoToolViaWorker(ctx, scopeProjectId, call);
            if (result.unclaimed && !workerGone) {
              workerGone = true;
              trace = joinTrace(trace, repoToolsOffNote("unclaimed"));
            }
            return result;
          },
          onToolCall: (call, result) => {
            trace = joinTrace(trace, `Checked ${describeRepoToolCall(call)}${result.ok ? "" : " (failed)"}`);
            lastPatchAt = Date.now();
            patch({ content: "", reasoning: trace });
            // Activity timeline: one row per completed call, streamed live.
            const step = toolStepFor(call, result.ok, Date.now());
            patchChain = patchChain
              .then(() => ctx.runMutation(internal.chatContext.appendToolStep, { messageId: messageId as any, step }))
              .catch(() => {});
          },
        });
      } catch (error) {
        await patchChain;
        const kept = keptPartial(error, (t) => stripLeadingEcho(stripInternalPhrasing(stripToolCallMarkup(streamVisibleText(t))), echoCtx));
        if (kept) return { ...(await keepCutReply(ctx, messageId as any, error, { ...kept, reasoning: joinTrace(trace, kept.reasoning) })), evidence: EMPTY_EVIDENCE };
        await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
          messageId: messageId as any,
          streaming: false,
        });
        await ctx.runMutation(internal.chatContext.removeEmptyAgentMessage, { messageId: messageId as any });
        throw error;
      }
      await patchChain;
      // The loop's answer is already free of tool-call text; a reply that
      // never got past tool calls gets the fallback instead of vanishing.
      let content = stripLeadingEcho(stripInternalPhrasing(stripToolCallMarkup(loop.answer)), echoCtx);
      if (!content.trim()) {
        // A grounded reply never vanishes: with no checks made (the model only
        // announced one), say so plainly instead of removing the bubble.
        content = workerGone
          ? noToolsFallback(userText)
          : loop.calls.length > 0
            ? toolBudgetFallback(userText)
            : noAnswerFallback(userText);
      }
      const reasoningDurationMs = Date.now() - startedAt;
      await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
        messageId: messageId as any,
        content,
        reasoning: trace || undefined,
        reasoningDurationMs,
        model: String(config.model ?? "") || undefined,
        modelProvider: String(config.provider ?? "") || undefined,
        streaming: false,
        ...(loop.checkedFiles.length ? { checkedFiles: loop.checkedFiles.slice(0, 20) } : {}),
        ...(lastTruncated && loop.answer.trim() ? { cutOff: TRUNCATED_CUT_OFF } : {}),
      });
      let keptId: Id<"messages"> | undefined = messageId as any;
      if (!content.trim()) {
        await ctx.runMutation(internal.chatContext.removeEmptyAgentMessage, { messageId: messageId as any });
        keptId = undefined;
      }
      return {
        content,
        reasoning: trace,
        reasoningDurationMs,
        messageId: keptId,
        evidence: collectRepoEvidence(loop.results),
        toolCalls: loop.repoCalls,
        budgetHit: loop.budgetHit,
      };
    };

    // "continue" after a cut reply: finish that reply in place (lib/chat/continueTurn.ts).
    const cut = isContinueRequest(userText) ? await ctx.runQuery(internal.chatContext.getContinueTarget, { userMessageId: args.userMessageId }) : null;
    const cutAgent = cut ? [...agents, ...(teamAgents ?? [])].find((a) => String(a._id) === String(cut.agentId)) : undefined;
    if (cut && cutAgent) {
      return await runContinueTurn(ctx, {
        target: cut, agent: cutAgent, projectName,
        prior: buildChatMessages(historyBefore(history, String(cut.messageId)), { selfAgentId: String(cutAgent._id), nameOf: agentNameOf }),
        config: await resolveConfigFromProviders(llmProviders, { ...(cutAgent as any), ...modelPrefs }, resolveOpts),
        scope: snapScope(cutAgent._id as any, cut.messageId, "chat"),
        clean: (t) => stripInternalPhrasing(stripToolCallMarkup(streamVisibleText(t))),
      });
    }

    // Personal chat (plan 039 PC3): the conversation's own agent answers, alone. No CTO pre-route, no handoff, no
    // @mention queue. Tasks only with a project attached and only when asked explicitly (D5), or when the model
    // read the message as "go ahead with the offer"; without a project a fixed sentence explains why.
    if (personal) {
      const agent = agents[0];
      const lastText = history[history.length - 1]?.content ?? "";
      const optionPick = isOptionPickText(lastText);
      const explicit = optionPick ? null : explicitTaskCommand(lastText);
      const roleOfPersonal = (id: string | undefined) => (String(id ?? "") === String(agent._id) ? agent.role : undefined);
      const personalConfig = await cheapestChatConfig(llmProviders, resolveOpts);
      const personalIntent = explicit
        ? null
        : await classifyIntent(lastText, personalConfig, null, {
            roles: ROLE_KEYS as unknown as IntentRoutingContext["roles"],
            team: [agent],
            historyLines: history.slice(-6).map((row) => `${row.authorType === "user" ? "User" : "Agent"}: ${row.content.slice(0, 300)}`),
            contextSummary: data.contextSummary,
          });
      const goOffer = !explicit && !optionPick && personalIntent?.goAhead === true && scopeProjectId ? findOfferedTask(history, roleOfPersonal) : null;
      if (explicit || goOffer) {
        if (!scopeProjectId || !personalConversationId) {
          await ctx.runMutation(internal.chatContext.insertAgentMessage, {
            agentId: agent._id as any,
            conversationId: args.conversationId,
            replyToMessageId: args.userMessageId,
            content: personalNoTaskReply(lastText),
          });
          return;
        }
        await startPersonalTask(ctx, {
          projectId: scopeProjectId,
          conversationId: personalConversationId,
          userMessageId: args.userMessageId,
          agent,
          command: explicit ?? goOffer?.command ?? lastText,
          title: goOffer?.title,
          fromOffer: goOffer !== null,
          ...(goOffer && history[goOffer.index]?.messageId ? { offerMessageId: history[goOffer.index].messageId } : {}),
        });
        return;
      }

      // The lane has no CTO, but the model still reads the request: only a
      // task it chose offers Create task, and a question never does (plan 021).
      // It fails closed to chat — the reply's own "this needs file writes"
      // still offers one through offerForReply.
      const personalWrite = planWriteOffer({ speaker: agent, isCto: resolveRoleKey(agent.role) === "cto", addressed: true, team: [agent], text: lastText, taskIntent: { kind: personalIntent?.intent === "task" ? "task" : "chat", runCommands: detectChatRunCommands(lastText) ?? undefined }, optionPick, repoSnapshot });
      const repoTools = scopeProjectId ? await repoToolsAvailability(ctx, scopeProjectId) : null;
      const useRepoTools = repoTools?.available === true;
      const skillLoader = chatSkillLoader(ctx, agent);
      const useToolLoop = useRepoTools || skillLoader !== undefined;
      const offNote = repoTools && !repoTools.available ? repoToolsOffNote(repoTools.reason) : undefined;
      const system = [
        ...buildPersonalChatSystem(agent, {
          projectName: scopeProjectId ? projectName : null,
          repoSnapshot,
          repoTools: useRepoTools,
          skillTool: skillLoader !== undefined,
        }),
        // Repo grounding only with a project attached (snapshot/tools);
        // without one it made every answer open with "belum saya cek repo".
        ...(scopeProjectId ? buildGroundingGuidance(useRepoTools, skillLoader !== undefined) : []),
        ...(scopeProjectId && personalWrite.offer ? buildPlanningGuidance(agent, { isOrchestrator: false, taskIntent: { kind: "task", frontend: false, backend: false, testing: false, security: false }, assigneeName: personalWrite.assignee ? roleLabel(personalWrite.assignee.role) : undefined, codeInChat: personalWrite.codeInChat, plan: personalWrite.plan }) : []),
        buildReplyFormatGuidance(personalIntent?.wantsOptions === true),
        useRepoTools
          ? buildRepoToolProtocol(MAX_REPO_TOOL_CALLS, { loadSkill: skillLoader !== undefined, pastWork: true })
          : skillLoader
            ? buildSkillToolProtocol()
            : "",
        turnContext(),
      ]
        .filter(Boolean)
        .join("\n");
      try {
        const config = await resolveConfigFromProviders(llmProviders, { ...(agent as any), ...modelPrefs }, resolveOpts);
        const result = await (useToolLoop ? streamGroundedReply : streamReplyToAgent)(
          agent._id as any,
          config,
          system,
          messagesFor(String(agent._id)),
          useToolLoop
            ? {
                maxCalls: useRepoTools ? MAX_REPO_TOOL_CALLS : 0,
                ...(skillLoader ? { skillLoader } : {}),
                ...(offNote ? { traceNote: offNote } : {}),
              }
            : offNote
              ? { traceNote: offNote }
              : undefined,
        );
        // Attached chat: a work-shaped request gets the Create task button
        // (explicit only: the user still presses it, D5), from the CTO or a code role.
        const personalOffer = scopeProjectId ? offerForReply(personalWrite, result.content) : null;
        if (result.messageId && personalOffer) await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, { messageId: result.messageId, taskOffer: personalOffer }).catch(() => undefined);
        if (scopeProjectId && result.messageId && result.content.trim() && !personalOffer) {
          const evidence = result.evidence ?? EMPTY_EVIDENCE;
          const unverified = [
            ...findUnverifiedRefs(result.content, evidence, repoSnapshot, 8, lastText),
            ...findUnquotedRefs(result.content, evidence),
            ...findUnverifiedOrphanClaims(result.content, evidence),
          ].slice(0, 8);
          if (unverified.length > 0) {
            await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
              messageId: result.messageId,
              unverifiedRefs: unverified,
            });
          }
        }
      } catch (err: any) {
        await ctx.runMutation(internal.chatContext.insertAgentMessage, {
          agentId: agent._id as any,
          conversationId: args.conversationId,
          content: chatFailureText(err),
          replyToMessageId: args.userMessageId,
        });
      }
      return;
    }


    // Project chat from here on: the project is required.
    const projectId = requireProjectId();
    const projectArgs: ReplyArgs = { ...args, projectId };

    // Greeting fast-path: a bare "hi" gets a brief LLM persona reply on minimal context (no history, no planning
    // guidance) — previous task commands must not drag an old topic into a full execution plan. ONE conversational
    // agent answers, not the whole team: fanning out to every agent made 12 sequential LLM calls and blew the action
    // timeout, leaving the first bubble stuck on "Thinking" forever.
    const lastContent = history[history.length - 1]?.content ?? "";
    // Who the user addressed: the ids the mention menu sends, plus any
    // "@Role"/"@Name" typed by hand — the menu is not the only way to address
    // a teammate, and a typed mention used to be routed as if nobody was.
    const enabledAgents = (await ctx.db.query("agents").collect())
      .filter((a) => a.isEnabled !== false)
      .map((a) => ({ ...a, _id: String(a._id) })) as unknown as ChatAgent[];
    const addressedPool = [
      ...new Map([...team, ...agents, ...enabledAgents].map((a) => [String(a._id), a])).values(),
    ];
    const menuPicked = (args.preferredAgentIds ?? [])
      .map((id) => addressedPool.find((a) => String(a._id) === String(id)))
      .filter((a): a is ChatAgent => Boolean(a));
    const pickedAgents = [...menuPicked, ...mentionTargets(lastContent, addressedPool, menuPicked)];
    const ctoPicked = orchestrator !== null && pickedAgents.some((a) => String(a._id) === String(orchestrator._id));
    // An explicit CTO pick still gets the CTO's answer; implementation work
    // is explained separately below and routed to a teammate.
    const mentionedAgents = pickedAgents;
    if (GREETING.test(lastContent.trim())) {
      const greetingHistory = [{ role: "user", content: lastContent.trim() }];
      // An @mention wins, else Support (the guidance role), else the
      // deterministic fallback. Never the CTO by default.
      const greeters = pickGreetingResponders(mentionedAgents, team);
      for (const agent of greeters) {
        try {
          const perAgentConfig = await resolveConfigFromProviders(llmProviders, { ...(agent as any), ...modelPrefs }, resolveOpts);
          await streamReplyToAgent(
            agent._id as any,
            perAgentConfig,
            buildGreetingSystem(agent, projectName),
            greetingHistory,
          );
        } catch (err: any) {
          console.error("Greeting reply failed:", err?.message ?? err);
          continue;
        }
      }
      return;
    }

    // Option picks are conversation, not orders: a bare design question followed by a choice must NOT auto-create
    // execution tasks (the user was just asking). The pick is answered in chat; the user asks for work explicitly when
    // they want it built.
    let isOptionPick = isOptionPickText(lastContent);

    const lastUserContent = lastContent;

    // One classification per turn answers two questions: is this work, and WHO
    // owns it. It runs before the explicit-command branch because "/task …" and
    // "kerjakan …" are routed like any other message (plan 021): without the
    // classifier's role the task would fall back to the whole team.
    const classifierConfig = await cheapestChatConfig(llmProviders, resolveOpts);
    let intent = await resolveIntent(ctx, projectId, lastUserContent, isOptionPick, classifierConfig, {
      team,
      history,
      contextSummary: data.contextSummary,
    });
    const routing = actionableRouting(intent.owner);

    // An explicit command ("/task …", "kerjakan …") or a bare go reply to a
    // Create task offer starts a task here and returns early. Plan 061 also
    // auto-creates for work-shaped messages further down; the Create task
    // button remains the manual path.
    const explicitCommand = isOptionPick ? null : explicitTaskCommand(lastUserContent);
    const roleOf = (id: string | undefined) => [...team, ...agents].find((a) => String(a._id) === String(id ?? ""))?.role;
    if (explicitCommand) {
      // "kerjakan itu" right after a CTO offer: the task is that offer and
      // the request it answered, not the bare words plus random turns.
      const backOffer = commandNeedsChatContext(explicitCommand) ? findOfferedTask(history, roleOf) : null;
      await dispatchTaskFromChat(ctx, projectArgs, {
        text: backOffer ? `${explicitCommand}\n\n${backOffer.command}` : explicitCommand,
        ...(backOffer ? { title: backOffer.title, conversationContext: false, offer: backOffer } : {}),
        team,
        orchestrator,
        ...(backOffer ? {} : { routing }),
      });
      return;
    }
    // The classifier read the message as "go ahead with what you offered":
    // no phrase list starts a task (lib/chat/intent.ts keeps only the shapes).
    if (!isOptionPick && intent.goAhead) {
      const offer = findOfferedTask(history, roleOf);
      if (offer) {
        await startOfferedTask(ctx, projectArgs, { offer: { ...offer, messageId: history[offer.index]?.messageId }, team, orchestrator });
        return;
      }
      // No offer to start: a bare "gas" is just chat.
    }
    // The classifier decides picks semantically, so an Indonesian / mixed
    // choice is handled like the English fast-path shape above: the chosen
    // option is the work to start, whatever vocabulary the pick used. The
    // nearest teammate reply before the pick must be the options prompt:
    // an older block that other turns already answered is closed.
    const optionsOffered = (() => {
      for (let i = history.length - 2; i >= 0; i -= 1) {
        const row = history[i];
        if (row.authorType === "user") return false;
        if (row.authorType !== "agent" || !row.content) continue;
        return OPTIONS_BLOCK.test(row.content);
      }
      return false;
    })();
    if (isOptionPickIntent(intent, optionsOffered)) {
      isOptionPick = true;
      intent = {
        ...intent,
        intent: "task",
        subtype: "implementation",
        requiresWorkspace: true,
        requiresExecution: true,
        wantsOptions: false,
      };
    }
    // `taskIntent.kind === "task"` makes the CTO propose a short plan and
    // end with the Create task sentence the web button keys on.
    let taskIntent = {
      ...intent.areas,
      kind: intent.intent === "task" ? "task" : "chat",
      subtype: intent.subtype,
      requiresWorkspace: intent.requiresWorkspace,
      requiresExecution: intent.requiresExecution,
      // "tolong jalankan tes" → ["npm run test"]: the CTO offers Create task
      // for exactly these lines instead of claiming it has no shell.
      runCommands: detectChatRunCommands(lastUserContent) ?? undefined,
    };

    // Lifecycle intents act on the active task instead of chatting.
    if (["continue", "pause", "cancel", "status", "approve", "reject"].includes(intent.intent)) {
      if (await handleLifecycleIntent(ctx, projectArgs, intent, lastUserContent)) return;
      // Fall through to chat for anything unmatched.
    }

    // Intelligent Router (Fast Router):
    // - Multiple @mentions → sequential multi-agent replies in the user's
    //   order (FIFO per agent). Each answers only as itself; earlier replies
    //   of this turn reach later speakers through their system section.
    // - A single mention or no mention → the conversational agent (ASK) /
    //   orchestrator (TASK). Pure questions get the cheapest adequate agent.
    // Repo tools for every agent answering in this turn (the routed owner, agents the user @mentioned): only when a
    // worker can serve them (the repo lives on the worker's host). Checked once per turn. Otherwise no tools, and the
    // grounding rule makes each agent say it has not checked.
    const repoTools = !isOptionPick ? await repoToolsAvailability(ctx, projectId) : null;

    // Work-shaped messages go to the CTO first (plan 059): it answers with a
    // short plan and @mentions the roles it needs. ASK messages keep the O3
    // deterministic route to the topic owner, with no CTO wrap-up.
    const runRequest = detectChatRunCommands(lastUserContent) !== null;
    const readOnlyWork = ["audit", "review"].includes(taskIntent.subtype ?? "");
    // The LLM's intent is the one authority on whether this is work (plan 021):
    // the change-verb classifier no longer overrides it. A write request the
    // classifier read as chat still gets the Create task offer from the reply
    // (planWriteOffer / offerForReply).
    const workShaped = !isOptionPick && !readOnlyWork && (taskIntent.kind === "task" || runRequest);
    // A pick is the user's decision on what to build, so its task starts from
    // the CTO's reply to the pick (the brief) — never from a second click on
    // the Create task button. The pick's own intent is the guard: a pick that
    // was not read as a build decision starts nothing.
    const pickStartsWork = isOptionPick && !readOnlyWork && taskIntent.kind === "task";

    // The CTO plans and reviews; it does not write code. When a user picks it
    // for implementation work, say so and name the teammate who will receive
    // the request instead of silently ignoring the pick.
    if (workShaped && ctoPicked) {
      const owner = routedOwners(routing, team).owners.find((a) => !isCtoAgent(a));
      if (owner) {
        await ctx.runMutation(internal.chatContext.insertSystemLine, {
          projectId,
          conversationId: args.conversationId,
          replyToMessageId: args.userMessageId,
          content: `The CTO does not write code. ${roleLabel(owner.role)} will handle this request.`,
        });
      }
    }

    // Plan 061: a work-shaped message gets its task in this same turn, and a
    // pick of the offered options starts the task for the chosen option with
    // the CTO's reply as its brief. The CTO still answers, but reports the
    // task instead of asking for confirmation.
    // dispatchTaskFromChat owns path safety, assignee/hint resolution and the
    // live-command dedupe, so a retry cannot create a second task.
    // A thread turn answers inside the thread's own task, but only while that
    // task still holds the work; a finished thread's new request starts a new
    // task, or the request would be discussed and nothing would run.
    const autoCreated = threadHoldsWork(scope.taskStatus)
      ? false
      : shouldAutoCreateTask({
          workShaped,
          runRequest,
          optionPick: isOptionPick,
          pickIsWork: pickStartsWork,
          pasted: isPastedContent(lastUserContent),
          mentionCount: mentionedAgents.length,
          autoCreateChatTasks: data.autoCreateChatTasks,
        });
    // The task is dispatched after the CTO reply so its structured handoff can
    // supply the owner when the classifier returned no role.
    let handoffOwner: ChatAgent | null = null;
    // The CTO reply that answers a pick: it becomes the task's brief, composed
    // by composeOfferedTask exactly like the Create task button composes it.
    let pickReply: { content: string; messageId?: Id<"messages"> } | null = null;

    let routed: ChatAgent | null = null;
    // The route's role, domain and code topic ride on the Create task offer's hint (P1a).
    let routeInfo: { role: string; domain: string | null; topic?: string } | null = null;
    if (mentionedAgents.length === 0) {
      if (orchestrator) {
        routed = orchestrator;
        // The CTO decides; the validated classifier route still names the role
        // the offer hands the work to, plus its domain and code topic (plan 021).
        if (routing?.role) {
          routeInfo = {
            role: routing.role,
            domain: routing.kind,
            ...(routing.files[0] ? { topic: routing.files[0] } : {}),
          };
        }
        const line = team.length > 1 ? systemRoutingLine([orchestrator]) : "";
        const routeMessageId = line && await ctx.runMutation(internal.chatContext.insertSystemLine, {
          projectId,
          conversationId: args.conversationId,
          replyToMessageId: args.userMessageId,
          content: line,
        });
        if (line) handoffLines.push(line);
        if (routeMessageId) {
          await ctx.runMutation(internal.chatContext.appendToolStep, {
            messageId: routeMessageId,
            step: { tool: "handoff", target: orchestrator.role, ok: true, at: Date.now() },
          }).catch(() => undefined);
        }
      } else {
        const classifiedAgent = routing?.role
          ? team.find((agent) => resolveRoleKey(agent.role) === routing.role && !isCtoAgent(agent))
          : undefined;
        const owner: ChatOwner<ChatAgent> | null = classifiedAgent
          ? { kind: "agent", agent: classifiedAgent, domain: routing?.kind ?? null, via: "llm" }
          : resolveChatOwner<ChatAgent>({
              text: lastUserContent,
              team,
              history,
              repoToolsAvailable: repoTools?.available === true,
              routing,
              rawOwner: intent.owner ?? null,
            });
        if (owner?.kind === "status") {
          await ctx.runMutation(internal.chatContext.insertSystemLine, {
            projectId,
            conversationId: args.conversationId,
            replyToMessageId: args.userMessageId,
            content: await taskStatusLine(ctx, projectId, team),
          });
          return;
        }
        if (owner?.kind === "agent") {
          routed = owner.agent;
          routeInfo = { role: owner.agent.role, domain: owner.domain, ...(owner.topic ? { topic: owner.topic } : {}) };
          // A one-agent team has no routing decision to show.
          const line = team.length > 1 ? systemRoutingLine([owner.agent]) : "";
          const handoffMessageId = line && await ctx.runMutation(internal.chatContext.insertSystemLine, {
            projectId,
            conversationId: args.conversationId,
            replyToMessageId: args.userMessageId,
            content: line,
          });
          // Not a reply, but a prior message for echo cleanup ("System: Sent to …").
          if (line) handoffLines.push(line);
          if (handoffMessageId) {
            await ctx
              .runMutation(internal.chatContext.appendToolStep, {
                messageId: handoffMessageId,
                step: { tool: "handoff", target: owner.agent.role, ok: true, at: Date.now() },
              })
              .catch(() => undefined);
          }
          // A routed question is answered (no plan). A code audit / security review routed to the Reviewer by its topic is
          // an audit, whatever the LLM labelled it (live test 4); a previous responder keeps the LLM's subtype. Work-shaped
          // messages (a change request, a paste, a run request) keep their intent: the owner replies with the offer.
          const preRoute = chatPreRouteAllowed({
            text: lastUserContent,
            intent,
            optionPick: isOptionPick,
            pasted: isPastedContent(lastUserContent),
            workShaped,
            runRequest,
          });
          if (preRoute && (owner.domain || owner.via === "previous")) {
            const routedSubtype = routedAnswerSubtype(owner.via === "previous" ? null : owner.domain, intent.subtype);
            if (intent.intent !== "ask" || intent.subtype !== routedSubtype) {
              intent = { ...intent, intent: "ask", subtype: routedSubtype };
              taskIntent = { ...taskIntent, kind: "chat", subtype: intent.subtype };
            }
          }
        }
      }
    }

    // An explicit @mention is binding and beats the topic router: "@Lead" is
    // a request to Lead even when the topic itself would route to CTO.
    const verifier = verificationResponder(team, routing);
    const responders: ChatAgent[] = mentionedAgents.length > 0 ? mentionedAgents : verifier ? [verifier] : routed ? [routed] : pickConversationalAgent(team);
    // Sequential multi-agent replies: each selected agent answers with its persona.
    // The queue grows when the CTO @mentions teammates in its reply (handoff).
    const queue = [...responders];
    // One shared budget: each reply up to MAX_REPO_TOOL_CALLS, the whole turn twice that.
    const toolBudget = createRepoToolBudget();
    // "Bekerja" line until the model's own first reasoning sentence lands.
    const intentLine = intentLineFor(intent, lastUserContent);
    const selfReview = isSelfReviewRequest(lastUserContent);
    const answered = new Set<string>();
    // Plan 059: teammates the CTO @mentions answer next, in order.
    const handoffFrom = new Map<string, { by: string; request: string }>();
    let handoffs = 0;
    let ctoDecisionLogged = false;
    // The CTO's reply could not be turned into a handoff at all (invalid JSON,
    // a role outside the registry, an echoed request). Distinct from "chose to
    // answer directly": nothing was assigned, so the trace must not claim the
    // turn needed no teammate.
    let handoffNotRecorded = false;
    for (let turn = 0; turn < queue.length; turn += 1) {
      const agent = queue[turn];
      if (answered.has(String(agent._id))) continue;
      answered.add(String(agent._id));
      const isCto = orchestrator !== null && agent._id === orchestrator._id;
      const handoffBy = handoffFrom.get(String(agent._id));
      // Write request: a short reply plus the Create task offer (lib/chat/writeOffer.ts).
      // O3: routed = addressed, so the owner System routed to can offer Create task.
      const isRouted = routed !== null && String(routed._id) === String(agent._id);
      const isMentioned = mentionedAgents.some((a) => String(a._id) === String(agent._id));
      const write = planWriteOffer({ speaker: agent, isCto, addressed: isRouted || isMentioned, mentioned: isMentioned, route: isRouted ? routeInfo : null, team, text: lastUserContent, taskIntent, optionPick: isOptionPick, repoSnapshot });
      const callCap = toolBudget.capForNextReply();
      const useRepoTools = repoTools?.available === true && !workerGone && callCap > 0;
      // Skill v2: load_skill is served here (no worker needed), with or without repo tools.
      const skillLoader = chatSkillLoader(ctx, agent);
      const useToolLoop = useRepoTools || skillLoader !== undefined;
      // Why this agent answers without repo tools, quietly in its trace.
      // "Off for the whole turn" is noted once, on the agents the user
      // addressed (not on each handoff teammate).
      const offNote = !repoTools
        ? undefined
        : !repoTools.available
          ? (handoffBy === undefined ? repoToolsOffNote(repoTools.reason) : undefined)
          : workerGone
            ? repoToolsOffNote("unclaimed")
            : callCap <= 0
              ? repoToolsOffNote("budget")
              : undefined;
      const system = [
        ...buildChatPersonaLines(agent, projectName, queue, repoSnapshot, useRepoTools),
        ...buildGroundingGuidance(useRepoTools, skillLoader !== undefined), // D5: stable lines first, per-turn after
        ...(intent.intent === "ask" ? buildAnswerGuidance(intent.subtype, intent.wantsOptions) : []),
        ...buildPlanningGuidance(agent, { isOrchestrator: isCto, hasRepoTools: useRepoTools, taskIntent, assigneeName: write.assignee ? roleLabel(write.assignee.role) : undefined, codeInChat: write.codeInChat, plan: write.plan, taskAlreadyCreated: autoCreated, pickReply: isOptionPick }),
        ...(isCto && !isOptionPick
          ? buildHandoffGuidance(team, String(agent._id), {
              hasRepoTools: useRepoTools,
              offReason: useRepoTools ? undefined : (offNote ?? repoToolsOffNote(repoTools?.reason)).replace(/^Repo tools off: /, ""),
            })
          : []),
        ...(isRouted && !(isCto && workShaped) ? [buildRoutedOwnerNotice(useRepoTools)] : []),
        ...(handoffBy ? [buildHandoffNotice(handoffBy.by, handoffBy.request)] : []),
        selfReview
          ? buildSelfReviewGuidance(previousReplyOf(history, String(agent._id)), useRepoTools)
          : "",
        // The classifier decides the format: it read whether the user asked
        // for alternatives to pick from. A pick never gets the options again.
        intent.intent === "ask" || isOptionPick ? buildReplyFormatGuidance(false) : OPTIONS_GUIDANCE,
      ]
        .filter(Boolean)
        .join("\n");

      const systemWithContext = [
        system,
        useRepoTools
          ? buildRepoToolProtocol(callCap, { loadSkill: skillLoader !== undefined, pastWork: true })
          : skillLoader
            ? buildSkillToolProtocol()
            : "",
        turnContext(),
      ]
        .filter(Boolean)
        .join("\n");

      let content: string;
      let result: StreamReplyResult;
      try {
        const perAgentConfig = await resolveConfigFromProviders(llmProviders, { ...(agent as any), ...modelPrefs }, resolveOpts);
        result = await (useToolLoop ? streamGroundedReply : streamReplyToAgent)(
          agent._id as any,
          perAgentConfig,
          systemWithContext,
          messagesFor(String(agent._id)),
          useToolLoop
            ? {
                maxCalls: useRepoTools ? callCap : 0, deadline: toolBudget.deadline,
                requireRead: intent.requiresWorkspace || intent.subtype === "audit" || (mentionsCode(lastUserContent) && !workShaped),
                ...(skillLoader ? { skillLoader } : {}),
                ...(offNote && !useRepoTools ? { traceNote: offNote } : {}),
                intentLine,
              }
            : { ...(offNote ? { traceNote: offNote } : {}), intentLine },
        );
        toolBudget.spend(result.toolCalls ?? 0);
        content = result.content;
        // The CTO's answer to a pick is the plan for the chosen option: it
        // becomes the task brief below (composeOfferedTask), like the button's.
        // A reply that re-opens the options is stripped to its plan, or the
        // card and the "Decision needed" tray would ask the user to pick again.
        if (isOptionPick && isCto && content.trim()) {
          const plan = stripOptionsReoffer(content);
          if (plan !== content) {
            content = plan;
            if (result.messageId) {
              await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, { messageId: result.messageId, content: plan }).catch(() => undefined);
            }
          }
          if (content.trim()) pickReply = { content, ...(result.messageId ? { messageId: result.messageId } : {}) };
        }
        if (handoffBy !== undefined && orchestrator && result.messageId) {
          await ctx.runMutation(internal.orgIntel.markChatHandoff, {
            messageId: result.messageId,
            fromAgentId: orchestrator._id as any,
          }).catch(() => undefined);
        }
        // Create task offer: the server's own reading of the request, stored on
        // the reply (the routed owner, or an @mentioned agent) so the button and "gas" never depend on wording.
        // A reply that spent its whole repo budget gets the offer too: the task runs the full job.
        const replyOffer = autoCreated
          ? null
          : offerForReply(write, content, { budgetHit: useRepoTools && (result.budgetHit === true || (result.toolCalls ?? 0) >= callCap) });
        if (replyOffer && result.messageId) await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, { messageId: result.messageId, taskOffer: replyOffer }).catch(() => undefined);
        // Post-answer check: file paths and file:line references the
        // answer cites but no tool result (or the snapshot) showed. A file the
        // reply only plans to create (write offer, or named by the user) is no claim.
        if (result.messageId && content.trim() && !replyOffer) {
          const evidence = result.evidence ?? EMPTY_EVIDENCE;
          const unverified = [
            ...findUnverifiedRefs(content, evidence, repoSnapshot, 8, lastUserContent),
            ...findUnquotedRefs(content, evidence),
            ...findUnverifiedOrphanClaims(content, evidence),
          ].slice(0, 8);
          if (unverified.length > 0) {
            await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
              messageId: result.messageId,
              unverifiedRefs: unverified,
            });
          }
        }
      } catch (err: any) {
        await ctx.runMutation(internal.chatContext.insertAgentMessage, {
          projectId: projectId,
          agentId: agent._id as any,
          conversationId: args.conversationId,
          content: chatFailureText(err),
          replyToMessageId: args.userMessageId,
        });
        continue;
      }

      if (content.trim()) {
        // Later speakers in this turn see this reply in their system
        // section; the user's message stays the last chat message.
        turnReplies.push({ name: agent.name, content: content.trim() });
        // Only the CTO assigns work: its handoff comes from one
        // schema-validated JSON object, never from @tokens in the prose. A
        // plain capability question stays with the speaker; an invalid
        // structured reply asks the user to pick a role. The Lead scopes and
        // clarifies the request - it never dispatches (plan 021).
        // The classifier said no role owns this message (a capability or
        // status question): the CTO answers alone, so no handoff is read.
        const noRoleOwns = intent.intent === "ask" && intent.owner !== undefined && intent.owner.role === null;
        if (isCto && !isOptionPick && !noRoleOwns && !OPTIONS_BLOCK.test(content)) {
          const availableRoles = [...new Set(team.map((a) => resolveRoleKey(a.role)).filter((r): r is NonNullable<typeof r> => r !== null))];
          const structured = await requestStructuredReply({
            reply: content,
            userRequest: lastUserContent,
            roles: availableRoles,
            config: globalConfig,
          });
          if (!structured) handoffNotRecorded = true;
          if (structured) {
            if (result.messageId) {
              await ctx.runMutation(internal.chatContext.updateStreamingAgentMessage, {
                messageId: result.messageId,
                handoff: structured.handoff,
              });
            }
            if (!handoffOwner) {
              // The owner must actually be able to do the work: a write task
              // goes to a code-writing role, a run request to a shell-capable
              // one. A read-only handoff (QA/Designer/Lead) never becomes the
              // owner of write work.
              const needsWriter = workShaped;
              for (const entry of structured.handoff) {
                if (isCtoRole(entry.role)) continue;
                const member = team.find(
                  (candidate) => resolveRoleKey(candidate.role) === entry.role && !isCtoAgent(candidate)
                );
                if (!member) continue;
                const canOwn = needsWriter
                  ? isCodeWritingRole(member.role)
                  : (rolePermissionsFor(member.role)?.shell ?? "none") !== "none";
                if (canOwn) {
                  handoffOwner = member;
                  break;
                }
              }
            }
            const unmatched = unmatchedHandoffRoles(structured.handoff, team);
            const targets = resolveHandoffTargets(structured.handoff, team, String(agent._id));
            if (isCto && structured.handoff.length > 0) {
              ctoDecisionLogged = true;
              const chosen = targets.map((target) => `@${roleLabel(target.agent.role)}`);
              await ctx.runMutation(internal.chatContext.insertSystemLine, {
                projectId,
                conversationId: args.conversationId,
                replyToMessageId: args.userMessageId,
                content: chosen.length
                  ? `CTO decision: ${chosen.join(", ")} — ${String(structured.handoff[0]?.instruction ?? "").slice(0, 200)}`
                  : `CTO decision refused: no teammate for ${structured.handoff.map((entry) => roleLabel(entry.role)).join(", ")}.`,
              });
            }
            if (unmatched.length) {
              await ctx.runMutation(internal.chatContext.insertSystemLine, {
                projectId,
                conversationId: args.conversationId,
                replyToMessageId: args.userMessageId,
                content: `No teammate for ${unmatched.map((role) => roleLabel(role)).join(", ")} on this project's team. CTO decision refused with reason: role not in the project registry.`,
              });
            }
            for (const { agent: mentioned, instruction } of targets) {
              if (handoffs >= MAX_HANDOFFS) break;
              if (answered.has(String(mentioned._id))) continue;
              if (queue.some((queued, index) => index > turn && String(queued._id) === String(mentioned._id))) continue;
              // For implementation work, the handoff selects the task owner;
              // it is not a chat-only specialist opinion. The worker executes
              // the task through the existing approval lifecycle. Letting the
              // teammate answer here produced misleading "I cannot edit files"
              // bubbles before the task was started.
              if (workShaped) continue;
              queue.push(mentioned);
              handoffFrom.set(String(mentioned._id), { by: agent.name, request: instruction });
              handoffs += 1;
              if (result.messageId) {
                await ctx.runMutation(internal.chatContext.appendToolStep, {
                  messageId: result.messageId,
                  step: { tool: "handoff", target: mentioned.role, ok: true, at: Date.now() },
                }).catch(() => undefined);
              }
            }
          }
        }
        if (isCto && !ctoDecisionLogged && !isOptionPick && team.length > 1) {
          await ctx.runMutation(internal.chatContext.insertSystemLine, {
            projectId,
            conversationId: args.conversationId,
            replyToMessageId: args.userMessageId,
            content: handoffNotRecorded
              ? "CTO decision not recorded: this reply could not be turned into a handoff, so no teammate was assigned. Name the role again or @mention it."
              : "CTO decision: answer directly — no teammate needed for this turn.",
          });
        }
      }
    }

    if (autoCreated) {
      // A pick names no work by itself: the task is the chosen option plus the
      // CTO's plan for it, composed and started exactly like the button or a
      // go reply (composeOfferedTask), so the pick never needs a second click.
      const picked = pickReply
        ? composeOfferedTask([...history, { authorType: "agent", content: pickReply.content }], history.length)
        : null;
      if (isOptionPick) {
        if (picked && pickReply) {
          await startOfferedTask(ctx, projectArgs, {
            offer: {
              command: picked.command,
              ...(picked.title ? { title: picked.title } : {}),
              reply: pickReply.content,
              ...(pickReply.messageId ? { messageId: pickReply.messageId } : {}),
            },
            team,
            orchestrator,
          });
        }
        // Without the CTO's reply there is no brief: nothing is created and the
        // Create task button under the previous reply stays the manual path.
      } else {
        await dispatchTaskFromChat(ctx, {
          ...projectArgs,
          ...(handoffOwner ? { preferredAgentIds: [handoffOwner._id as Id<"agents">] } : {}),
        }, {
          text: lastUserContent,
          team,
          orchestrator,
          routing,
          title: lastUserContent.split("\n")[0].slice(0, 80),
          conversationContext: false,
        });
      }
    }

    // Several @mentioned teammates can independently report the same
    // "task already created" fact. The task card is authoritative; keep the
    // first reply and drop the echoes so the thread stays readable.
    const turnReplyRows = (await ctx.runQuery(internal.chatContext.repliesForTurn, {
      userMessageId: args.userMessageId,
    })) as any[];
    const firstEcho = new Map<string, string>();
    for (const reply of turnReplyRows) {
      const key = replyEchoKey(reply.content);
      if (key && !firstEcho.has(key)) firstEcho.set(key, String(reply._id));
    }
    for (const reply of turnReplyRows) {
      const key = replyEchoKey(reply.content);
      if (!key || firstEcho.get(key) === String(reply._id)) continue;
      await ctx.runMutation(internal.chatContext.deleteAgentReply, { messageId: reply._id }).catch(() => undefined);
    }
}
