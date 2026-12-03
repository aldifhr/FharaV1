import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { permissionModeValidator, type PermissionMode } from "./lib/permissionModes";
import { MAX_TOOL_STEPS } from "./lib/chat/activity";
import type { Doc, Id } from "./_generated/dataModel";
import { loadProviderPool } from "./lib/llmResolver";
import { activeParticipantRows, selectDefaultChatAgents } from "./conversations";
import { mergeLoadableSkills, normalizeSkillLoading, skillsSectionWithInvoked } from "./lib/skillRuntime";
import { invokedSkillsField } from "./lib/invokedSkillsSchema";
import { resolveInvokedSkills } from "./lib/chat/invokedSkills";
import { loadLibrarySkills, loadPromptSkills } from "./skillLibrary";
import { loadMemorySection, loadRecalledSection } from "./memories";
import { storedAgentReply } from "./lib/chat/strip";
import { isContinueRequest } from "./lib/chat/continueReply";
import { ChatStoppedError } from "./lib/chat/replyStop";
import { chatScopeOf, type ChatScope } from "./lib/conversationShape";
import { CONTEXT_MEASURE_LIMIT, THREAD_CONTEXT_KEEP, carriedTokens, contextUsage } from "./lib/threadContext";
import { stripFileAttachments, threadMessagesDesc } from "./lib/threadMessages";
import { titleConversationFromMessage } from "./lib/threadTitle";
import { effectiveTeamIds, projectTeamIds } from "./lib/projectTeam";
import { isSystemLine, normalizeSystemLine, SYSTEM_VOICE } from "./lib/systemLine";
import { routingHintValidator } from "./lib/routingHint";
import { handoffValidator } from "./schema";

/**
 * A quote stays inside its scope: the same project for project chat, the
 * same conversation for a personal chat (its messages carry no projectId).
 */
export function sameQuoteScope(
  quoted: Pick<Doc<"messages">, "projectId" | "conversationId">,
  message: { projectId?: Id<"projects">; conversationId?: Id<"conversations"> }
): boolean {
  if (message.projectId) return quoted.projectId === message.projectId;
  return Boolean(message.conversationId) && quoted.conversationId === message.conversationId;
}

export const insertUserMessage = internalMutation({
  args: {
    projectId: v.id("projects"),
    content: v.string(),
    conversationId: v.optional(v.id("conversations")),
    quotedMessageId: v.optional(v.id("messages")),
    preferredAgentIds: v.optional(v.array(v.id("agents"))),
    permissionMode: v.optional(permissionModeValidator),
    /** Plan 055: the composer's model pick for this turn (absent = Auto). */
    preferredModelRowId: v.optional(v.id("llmModels")),
    clientId: v.optional(v.string()),
    invokedSkills: invokedSkillsField,
  },
  handler: async (ctx, args) => insertChatUserMessage(ctx, args),
});

/** insertUserMessage's logic, callable inside another mutation (messages.send). */
export async function insertChatUserMessage(
  ctx: MutationCtx,
  args: {
    /** Absent for a personal chat message (plan 039 D1). */
    projectId?: Id<"projects">;
    content: string;
    conversationId?: Id<"conversations">;
    quotedMessageId?: Id<"messages">;
    preferredAgentIds?: Id<"agents">[];
    permissionMode?: PermissionMode;
    /** Plan 055: the composer's model pick for this turn (absent = Auto). */
    preferredModelRowId?: Id<"llmModels">;
    clientId?: string;
    /** Paradev C3: canonical skill names, already checked against the team. */
    invokedSkills?: string[];
  }
): Promise<Id<"messages">> {
  const content = args.content.trim();
  if (!content) throw new Error("Message is required");
  if (content.length > 8000) throw new Error("Message is too long");
  if (args.quotedMessageId) {
    const quoted = await ctx.db.get(args.quotedMessageId);
    if (!quoted || !sameQuoteScope(quoted, args)) throw new Error("Quoted message not found");
  }
  // Durable chat reply (t3code idea #1): the reply lifecycle lives on the
  // message (replyStatus), claimed by replyToChat. Chat messages no longer
  // enter the worker queue (queueStatus): no worker ever claimed them, so
  // they sat "pending" forever and inflated the pickup count.
  const replyOptions = {
    ...(args.preferredAgentIds?.length ? { preferredAgentIds: args.preferredAgentIds } : {}),
    ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
    ...(args.preferredModelRowId ? { preferredModelRowId: args.preferredModelRowId } : {}),
  };
  if (!args.projectId && !args.conversationId) throw new Error("Message needs a project or a conversation");
  const messageId = await ctx.db.insert("messages", {
    ...(args.projectId ? { projectId: args.projectId } : {}),
    authorType: "user",
    content,
    conversationId: args.conversationId,
    ...(args.quotedMessageId ? { quotedMessageId: args.quotedMessageId } : {}),
    replyStatus: "pending",
    ...(args.clientId ? { clientId: args.clientId } : {}),
    ...(Object.keys(replyOptions).length ? { replyOptions } : {}),
    ...(args.invokedSkills?.length ? { invokedSkills: args.invokedSkills } : {}),
  });
  // The first request names the thread (lib/threadTitle.ts): every later
  // message, and an agent's reply, leaves the name alone, and a rename
  // (`threads.rename`) sets it first so it stands.
  await titleConversationFromMessage(ctx, args.conversationId, content);
  return messageId;
}

/** The user pressed Stop on the reply to this message (lib/chat/replyStop.ts): a late run writes nothing more. */
async function replyStopped(ctx: MutationCtx, replyToMessageId: Id<"messages"> | undefined): Promise<boolean> {
  if (!replyToMessageId) return false;
  return (await ctx.db.get(replyToMessageId))?.replyStatus === "stopped";
}

export const insertAgentMessage = internalMutation({
  args: {
    // Absent for a personal chat reply (plan 039 D1).
    projectId: v.optional(v.id("projects")),
    agentId: v.optional(v.id("agents")),
    content: v.string(),
    replyToMessageId: v.optional(v.id("messages")),
    taskId: v.optional(v.id("tasks")),
    conversationId: v.optional(v.id("conversations")),
    handoff: v.optional(handoffValidator),
    card: v.optional(
      v.object({
        kind: v.union(v.literal("assignment"), v.literal("push"), v.literal("qa"), v.literal("verification"), v.literal("changes"), v.literal("role_choice")),
        data: v.any(),
      })
    ),
  },
  handler: async (ctx, args) => {
    const content = storedAgentReply(args.content.trim());
    if (!content && !args.card) return null;
    if (await replyStopped(ctx, args.replyToMessageId)) return null;
    // A reply that finishes after its conversation was deleted has nowhere to go.
    if (args.conversationId && !(await ctx.db.get(args.conversationId))) return null;
    return await ctx.db.insert("messages", {
      ...(args.projectId ? { projectId: args.projectId } : {}),
      agentId: args.agentId,
      authorType: "agent",
      content,
      replyToMessageId: args.replyToMessageId,
      taskId: args.taskId,
      conversationId: args.conversationId,
      ...(args.handoff && args.handoff.length ? { handoff: args.handoff } : {}),
      ...(args.card ? { card: args.card } : {}),
    });
  },
});

/** Replies to one user turn, for near-duplicate cleanup after all agents answer. */
export const repliesForTurn = internalQuery({
  args: { userMessageId: v.id("messages") },
  handler: async (ctx, args) =>
    await ctx.db
      .query("messages")
      .withIndex("by_reply_to", (q) => q.eq("replyToMessageId", args.userMessageId))
      .collect(),
});

/** Remove a duplicate agent reply only; never touch a card, offer or pinned message. */
export const deleteAgentReply = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    // Echo cleanup only targets duplicates chosen by replyEchoKey. Their
    // repeated task offer is noise; the first reply keeps its offer/card.
    if (!message || message.authorType !== "agent" || message.card || message.pinned) return false;
    await ctx.db.delete(args.messageId);
    return true;
  },
});

/**
 * A System status line (plan §2.5): "Sent to Backend", "Task created ·
 * planning", "Nothing running". No agent, English only, no @name, never
 * sent to a model (buildChatMessages skips it).
 */
export const insertSystemLine = internalMutation({
  args: {
    projectId: v.optional(v.id("projects")),
    conversationId: v.optional(v.id("conversations")),
    taskId: v.optional(v.id("tasks")),
    replyToMessageId: v.optional(v.id("messages")),
    content: v.string(),
    card: v.optional(v.object({ kind: v.literal("assignment"), data: v.any() })),
  },
  handler: async (ctx, args) => {
    const content = normalizeSystemLine(args.content);
    if (!content && !args.card) return null;
    if (await replyStopped(ctx, args.replyToMessageId)) return null;
    return await ctx.db.insert("messages", {
      ...(args.projectId ? { projectId: args.projectId } : {}),
      authorType: "agent",
      voice: SYSTEM_VOICE,
      content,
      replyToMessageId: args.replyToMessageId,
      taskId: args.taskId,
      conversationId: args.conversationId,
      ...(args.card ? { card: args.card } : {}),
    });
  },
});

/**
 * The message a user message quotes (chat "Reply"), with what routing needs:
 * the author's role, whether it is still an enabled team member, and how
 * many teammates the user @mentioned in the reply text.
 */
export const getQuoteForReply = internalQuery({
  args: { userMessageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.userMessageId);
    if (!message?.quotedMessageId) return null;
    const quoted = await ctx.db.get(message.quotedMessageId);
    if (!quoted || !sameQuoteScope(quoted, message)) return null;
    // A personal chat message has no project, so no team (plan 039).
    const project = message.projectId ? await ctx.db.get(message.projectId) : null;
    const teamIds = await projectTeamIds(ctx, project);
    const team = (await Promise.all(teamIds.map((id) => ctx.db.get(id)))).filter(
      (a): a is Doc<"agents"> => a !== null && a.isEnabled !== false
    );
    const agent = quoted.agentId ? team.find((a) => a._id === quoted.agentId) ?? (await ctx.db.get(quoted.agentId)) : null;
    return {
      quote: {
        authorType: quoted.authorType,
        agentId: quoted.agentId ? String(quoted.agentId) : undefined,
        role: agent?.role,
        content: quoted.content,
        inTeam: quoted.agentId ? team.some((a) => a._id === quoted.agentId) : undefined,
      },
      // The composer's structured mention ids, never a parse of the text.
      userMentionCount: message.replyOptions?.preferredAgentIds?.length ?? 0,
    };
  },
});

export const checkAlreadyReplied = internalQuery({
  args: { userMessageId: v.id("messages") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("messages")
      .withIndex("by_reply_to", (q) => q.eq("replyToMessageId", args.userMessageId))
      .first();
    return existing !== null;
  },
});

/**
 * Streaming reply rows: the chat action creates the agent message first,
 * then patches content/reasoning as SSE chunks arrive so the UI shows the
 * bubble and its reasoning trace live. The reply guard
 * (checkAlreadyReplied) reads by replyToMessageId, so an early row still
 * blocks duplicate replies.
 */
export const createStreamingAgentMessage = internalMutation({
  args: {
    // Absent for a personal chat reply (plan 039 D1).
    projectId: v.optional(v.id("projects")),
    agentId: v.optional(v.id("agents")),
    conversationId: v.optional(v.id("conversations")),
    replyToMessageId: v.optional(v.id("messages")),
    // A thread turn: the bubble renders in that task's thread.
    taskId: v.optional(v.id("tasks")),
    intentLine: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Thrown, not null: the run needs an id to stream into, and it ends quietly once stopped (lib/chat/replyRun.ts).
    if (await replyStopped(ctx, args.replyToMessageId)) throw new ChatStoppedError();
    return await ctx.db.insert("messages", {
      ...(args.projectId ? { projectId: args.projectId } : {}),
      agentId: args.agentId,
      authorType: "agent",
      content: "",
      replyToMessageId: args.replyToMessageId,
      conversationId: args.conversationId,
      ...(args.taskId ? { taskId: args.taskId } : {}),
      streaming: true,
      ...(args.intentLine ? { intentLine: args.intentLine } : {}),
    });
  },
});

export const updateStreamingAgentMessage = internalMutation({
  args: {
    messageId: v.id("messages"),
    content: v.optional(v.string()),
    reasoning: v.optional(v.string()),
    reasoningDurationMs: v.optional(v.number()),
    model: v.optional(v.string()),
    modelProvider: v.optional(v.string()),
    streaming: v.optional(v.boolean()),
    checkedFiles: v.optional(v.array(v.string())),
    unverifiedRefs: v.optional(v.array(v.string())),
    intentLine: v.optional(v.string()),
    handoff: v.optional(handoffValidator),
    taskOffer: v.optional(v.object({ kind: v.string(), commands: v.optional(v.array(v.string())), assigneeAgentId: v.optional(v.string()), brief: v.optional(v.string()), hint: v.optional(routingHintValidator) })),
    // A reply kept with partial text (lib/chat/continueReply.ts); clearCutOff drops the marker (Continue started).
    cutOff: v.optional(v.object({ kind: v.union(v.literal("interrupted"), v.literal("truncated")), reason: v.string() })),
    clearCutOff: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { messageId, clearCutOff, ...patch } = args;
    // A stopped bubble keeps what it showed when Stop was pressed: no late text, offer or cut-off.
    if ((await ctx.db.get(messageId))?.stopped) return null;
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) cleaned[key] = value;
    }
    if (clearCutOff && !patch.cutOff) cleaned.cutOff = undefined;
    if (typeof patch.content === "string") cleaned.content = storedAgentReply(patch.content);
    await ctx.db.patch(messageId, cleaned);
    return null;
  },
});

/**
 * Activity timeline: append one completed tool call to the reply as it
 * finishes, so the UI streams the steps live. Capped (MAX_TOOL_STEPS).
 */
export const appendToolStep = internalMutation({
  args: {
    messageId: v.id("messages"),
    step: v.object({
      tool: v.string(),
      target: v.optional(v.string()),
      lines: v.optional(v.string()),
      ok: v.boolean(),
      at: v.number(),
      output: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.stopped) return null;
    const steps = message.toolSteps ?? [];
    if (steps.length >= MAX_TOOL_STEPS) return null;
    await ctx.db.patch(args.messageId, { toolSteps: [...steps, args.step] });
    return null;
  },
});

/**
 * The cut reply a "continue" message resumes (lib/chat/continueReply.ts):
 * the quoted message (Continue button) or the latest agent reply before
 * it in the same conversation, when that reply carries `cutOff`.
 */
export const getContinueTarget = internalQuery({
  args: { userMessageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.userMessageId);
    if (!message || message.authorType !== "user" || !message.conversationId || !isContinueRequest(message.content)) return null;
    const shape = (m: Doc<"messages">) =>
      m.authorType === "agent" && m.cutOff && m.agentId && m.conversationId === message.conversationId && !m.streaming
        ? { messageId: m._id, agentId: m.agentId, content: m.content, reasoning: m.reasoning ?? "", cutOff: m.cutOff }
        : null;
    if (message.quotedMessageId) {
      const quoted = await ctx.db.get(message.quotedMessageId);
      return quoted ? shape(quoted) : null;
    }
    const earlier = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", message.conversationId))
      .order("desc")
      .take(20);
    // System lines ("Sent to Backend", status lines) are never the reply to continue (O3).
    const lastReply = earlier.find((m) => m._creationTime < message._creationTime && m.authorType === "agent" && !isSystemLine(m) && !m.taskId);
    return lastReply ? shape(lastReply) : null;
  },
});

/** Drop a streamed agent message that ended with no content and no card. */
export const removeEmptyAgentMessage = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (message && message.authorType === "agent" && !message.content.trim() && !message.card) {
      await ctx.db.delete(args.messageId);
    }
    return null;
  },
});

/**
 * The scope a chat reply runs in (plan 039, rule PC-S1), read from the
 * conversation row on the server: never from a client argument. A message
 * without a conversation (legacy) is a project chat message of its own
 * project. Null when neither resolves (deleted rows).
 */
export const getChatScope = internalQuery({
  args: {
    userMessageId: v.id("messages"),
    conversationId: v.optional(v.id("conversations")),
  },
  handler: async (ctx, args): Promise<ChatScope | null> => {
    const message = await ctx.db.get(args.userMessageId);
    if (!message) return null;
    const conversationId = message.conversationId ?? args.conversationId;
    const conversation = conversationId ? await ctx.db.get(conversationId) : null;
    // A thread turn: the answered message belongs to a task, so the whole turn
    // (replies, cards, system lines) renders in that thread, and the task's
    // status says whether that thread already holds the work.
    const taskId = message.taskId ?? null;
    const task = taskId ? await ctx.db.get(taskId) : null;
    const taskStatus = task?.status ?? null;
    if (conversation) return { ...chatScopeOf(conversation), taskId, taskStatus };
    if (!message.projectId) return null;
    return { kind: "project", agentId: null, projectId: message.projectId, taskId, taskStatus };
  },
});

export const getProjectPath = internalQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    return project ? { workspacePath: project.workspacePath } : null;
  },
});

export const getContext = internalQuery({
  args: {
    projectId: v.id("projects"),
    conversationId: v.optional(v.id("conversations")),
    preferredAgentIds: v.optional(v.array(v.id("agents"))),
    /** The user message being answered: history stops there, so a reply
     *  never answers a newer message sent while it was queued. */
    userMessageId: v.optional(v.id("messages")),
    /** Thread turn: read the thread's own history, not the project chat. */
    taskId: v.optional(v.id("tasks")),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId);
    if (!project) return { agents: [], projectName: "", history: [] };
    const anchor = args.userMessageId ? await ctx.db.get(args.userMessageId) : null;

    // Plan 007: when a conversation is given, participation is read from the
    // persisted participant rows (still gated on membership + enabled, since a
    // participant may have been disabled or removed from the team since it
    // joined). Without one, the historical selection runs as fallback.
    // Mentions always win: an explicit @mention supersedes the persisted
    // participant set, otherwise the conversational agent answers.
    let selected: Doc<"agents">[];
    const mentioned = args.preferredAgentIds?.length
      ? (await Promise.all(args.preferredAgentIds.map((id) => ctx.db.get(id))))
          .filter((a): a is Doc<"agents"> => a !== null && a.isEnabled !== false)
      : [];
    if (args.conversationId) {
      const rows = await activeParticipantRows(ctx, args.conversationId);
      const agents = await Promise.all(rows.map((row) => ctx.db.get(row.agentId)));
      const team = await projectTeamIds(ctx, project);
      selected = agents.filter((agent): agent is Doc<"agents"> => {
        if (!agent) return false;
        if (agent.isEnabled === false) return false;
        return team.includes(agent._id);
      });
      if (mentioned.length > 0) {
        selected = mentioned.filter((a) => team.includes(a._id));
      } else if (selected.length === 0) {
        // O3: To: Team (no participant). chat.ts routes the message to its
        // topic owner from the team; this only keeps `agents` non-empty.
        const all = await ctx.db.query("agents").collect();
        selected = selectDefaultChatAgents(team, all);
      }
    } else {
      const all = await ctx.db.query("agents").collect();
      selected =
        mentioned.length > 0
          ? mentioned
          : selectDefaultChatAgents(effectiveTeamIds(project.agentIds, all), all, args.preferredAgentIds);
    }

    // Context isolation: every turn answers from the thread it happens in.
    // A chat turn reads its own conversation (never a sibling conversation in
    // the same project), read by conversation so a busy sibling cannot push it
    // out of the window, and a conversation of another project yields nothing.
    // Messages without conversationId are legacy pre-007 and are only
    // included when no conversation is scoped.
    const conversation = args.conversationId ? await ctx.db.get(args.conversationId) : null;
    const inProject = conversation?.projectId === args.projectId;
    // A thread turn answers from its own thread: the task's bubbles plus the
    // chat the task was started from (lib/threadMessages.ts, the same merge
    // messages.listByTask shows). The project chat is never read.
    const threadTask = args.taskId ? await ctx.db.get(args.taskId) : null;
    const threadConversationId = threadTask?.conversationId ?? null;
    const threadRef = {
      ...(args.taskId ? { taskId: args.taskId } : {}),
      ...(args.taskId ? (threadConversationId ? { conversationId: threadConversationId } : {}) : args.conversationId && inProject ? { conversationId: args.conversationId } : {}),
    };
    // The thread's own row carries the gauge its last turn measured and the
    // summary its last compaction wrote (lib/threadContext.ts).
    const threadRow = args.taskId
      ? await ctx.db.query("threadIndex").withIndex("by_task", (q) => q.eq("taskId", args.taskId!)).unique()
      : args.conversationId && inProject
        ? await ctx.db.query("threadIndex").withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId!)).unique()
        : null;
    const rows = args.taskId || (args.conversationId && inProject)
      ? await threadMessagesDesc(ctx, threadRef, CONTEXT_MEASURE_LIMIT)
      : !args.conversationId
        ? await ctx.db.query("messages").withIndex("by_project", (q) => q.eq("projectId", args.projectId)).order("desc").take(200)
        : [];
    // The thread's carried messages: everything written after its last
    // compaction, which is what the gauge measures and what the prompt may
    // carry. A thread turn keeps its own bubbles; a chat turn drops
    // task-linked rows, which are a thread's activity, not chat history.
    const historyFrom = threadRow?.contextSummaryAt ?? 0;
    const carried = rows
      .filter((m) => m.projectId === args.projectId)
      .filter((m) => Boolean(args.taskId) || !m.taskId)
      .filter((m) => m._creationTime > historyFrom);
    // The window stops at the message being answered. Its place in the
    // newest-first read decides that, not its timestamp: messages written in
    // one millisecond share a `_creationTime`, which let a message sent while
    // this reply was queued into the answer's history. An anchor a compaction
    // already summarised falls back to the timestamp, which then leaves the
    // window empty (the turn answers from the summary alone).
    const anchorAt = anchor ? carried.findIndex((row) => row._id === anchor._id) : -1;
    const windowRows =
      anchorAt >= 0 ? carried.slice(anchorAt) : carried.filter((m) => !anchor || m._creationTime <= anchor._creationTime);
    const history = windowRows
      .slice(0, THREAD_CONTEXT_KEEP)
      .reverse()
      .map((m) => ({
        authorType: m.authorType,
        // Lets a reply find the speaker's own previous message ("koreksi").
        agentId: m.agentId,
        // The file attachment appends context the agents do not need to see
        // again; the compacted summary already carries it.
        content: stripFileAttachments(m.content),
        // The server-detected Create task offer on a CTO reply (go replies).
        // The message id: a go reply marks the offer it starts as used.
        messageId: m._id,
        ...(m.taskOffer ? { taskOffer: m.taskOffer } : {}),
        ...(m.voice ? { voice: m.voice } : {}),
        ...(m.handoffFromAgentId ? { handoffFromAgentId: m.handoffFromAgentId } : {}),
      }));
    // The gauge the thread list shows: the summary a compaction wrote plus
    // every turn it left in place, against the 1M-token window.
    const usage = contextUsage(carriedTokens(threadRow?.contextSummary, carried.map((m) => m.content)));

    // Plan 016: the active task for router context (title + status). A thread
    // turn reports the task of its own thread, never a sibling thread's work.
    let activeTask: { title: string; status: string } | null = null;
    if (threadTask) {
      activeTask = { title: threadTask.title, status: threadTask.status };
    } else {
      const activeRows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", "running"))
        .collect();
      const queuedRows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", "queued"))
        .collect();
      for (const row of [...activeRows, ...queuedRows]) {
        if (row.projectId === args.projectId) {
          activeTask = { title: row.title, status: row.status };
          break;
        }
      }
    }

    // The thread's own compaction summary (lib/threadContext.ts): what replaced
    // the older turns, so the prompt carries the summary + the turns after it.
    // The older `contextSummaries` table is only read when the thread row has
    // none (writes go to the thread row, which covers chat and task threads).
    let contextSummary: string | undefined = threadRow?.contextSummary;
    if (!contextSummary && args.conversationId && inProject) {
      const summaries = await ctx.db
        .query("contextSummaries")
        .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId!))
        .order("desc")
        .take(1);
      contextSummary = summaries[0]?.summary;
    }

    // Library skills ride as a separate pre-rendered section so only the
    // chat persona (not the classifier/chooser snippets) carries them.
    // Skill v2: inline agents get the budgeted sections as before; on_demand
    // agents get the index plus their skills for the local load_skill tool.
    // The whole project team — the conversational agent is picked from here,
    // not from the (possibly mention-stale) participant set.
    const teamAgents = await Promise.all(
      (await projectTeamIds(ctx, project)).map((id) => ctx.db.get(id))
    );
    // Paradev C3: skills the answered message invoked ("/<skill>"), inline for
    // this turn only, on every shape, so whichever agent O3 routes the
    // message to (its topic owner) carries them.
    const invoked = (await resolveInvokedSkills(ctx, anchor?.invokedSkills, teamAgents)).skills;
    // The shared library, per agent: a bodiless index of the skills it may
    // use (load_skill fetches a body through internal.skillLibrary.body).
    const agentShape = async (a: Doc<"agents">) => {
      const skills = await loadPromptSkills(ctx, a);
      const mode = normalizeSkillLoading(a.skillLoading);
      const library = await loadLibrarySkills(ctx, a);
      const loadable = mergeLoadableSkills(mode === "on_demand" ? skills : undefined);
      return {
      _id: a._id,
      name: a.name,
      role: a.role,
      systemPrompt: a.systemPrompt,
      skillsSection: skillsSectionWithInvoked(skills, mode, invoked, library) || undefined,
      ...(loadable.length ? { onDemandSkills: loadable } : {}),
      ...(library.length ? { librarySkills: library } : {}),
      // Pinned memories for this agent in this project, after the skills.
      // Plan L4: then the unpinned memories this message recalls (a second
      // section, so the pinned prefix above stays byte-identical).
      memorySection:
        [
          await loadMemorySection(ctx, { projectId: args.projectId, agentId: a._id }),
          anchor?.content ? await loadRecalledSection(ctx, { projectId: args.projectId, agentId: a._id }, anchor.content) : "",
        ]
          .filter(Boolean)
          .join("\n\n") || undefined,
      };
    };

    const team = teamAgents.filter(
      (a): a is Doc<"agents"> => a !== null && a.isEnabled !== false
    );

    // Shared pool assembly (connections + models, encrypted key only) —
    // see lib/llmResolver.ts. chat.ts decrypts on the backend for its own call.
    const llmProviders = await loadProviderPool(ctx, { projectId: project._id, includeOpencode: true });

    return {
      agents: await Promise.all(selected.map(agentShape)),
      team: await Promise.all(team.map(agentShape)),
      projectName: project.name,
      history,
      contextSummary,
      // The gauge of this thread's context (0–100% of the 1M window) and when
      // its last compaction ran, for the turn and the thread list.
      contextUsage: usage,
      contextCompactedAt: threadRow?.contextSummaryAt ?? null,
      activeTask,
      llmProviders,
      autoCreateChatTasks: project.autoCreateChatTasks,
      // Plan 043: the conversation's goal rides into the turn context.
      goal: conversation?.goal,
    };
  },
});

/**
 * Personal chat context (plan 039 PC3): the conversation's one agent, its
 * last 12 messages read by conversation (anchored at the user message), the
 * latest summary and the provider pool. No team, no active task. Memory:
 * pinned shared + this agent's; project memory only once a project is
 * attached (the project id comes from the conversation row).
 */
export const getPersonalContext = internalQuery({
  args: {
    conversationId: v.id("conversations"),
    userMessageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation || conversation.kind !== "personal" || !conversation.agentId) {
      return { agents: [], team: [], projectName: "", history: [], llmProviders: await loadProviderPool(ctx) };
    }
    const project = conversation.projectId ? await ctx.db.get(conversation.projectId) : null;
    const agent = await ctx.db.get(conversation.agentId);
    const usable = agent && agent.isEnabled !== false && agent.retiredAt === undefined ? agent : null;
    const anchor = args.userMessageId ? await ctx.db.get(args.userMessageId) : null;
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .order("desc")
      .take(200);
    // The window stops at the message being answered, by its place in the
    // newest-first read (the rule getContext states): its timestamp does not
    // tell it apart from a message written in the same millisecond.
    const anchorAt = anchor ? rows.findIndex((row) => row._id === anchor._id) : -1;
    const windowRows = anchorAt >= 0 ? rows.slice(anchorAt) : rows;
    const history = windowRows
      .filter((m) => !m.taskId && (anchorAt >= 0 || !anchor || m._creationTime <= anchor._creationTime))
      .slice(0, THREAD_CONTEXT_KEEP)
      .reverse()
      .map((m) => ({
        authorType: m.authorType,
        agentId: m.agentId,
        content: stripFileAttachments(m.content),
        // The message id: a go reply marks the offer it starts as used.
        messageId: m._id,
        ...(m.taskOffer ? { taskOffer: m.taskOffer } : {}),
        ...(m.voice ? { voice: m.voice } : {}),
        ...(m.handoffFromAgentId ? { handoffFromAgentId: m.handoffFromAgentId } : {}),
      }));
    const summaries = await ctx.db
      .query("contextSummaries")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .order("desc")
      .take(1);
    // Paradev C3: the answered message's invoked skills, from this agent's own.
    const invoked = (await resolveInvokedSkills(ctx, anchor?.invokedSkills, [usable])).skills;
    const shape = async (a: Doc<"agents">) => {
      const skills = await loadPromptSkills(ctx, a);
      const mode = normalizeSkillLoading(a.skillLoading);
      const library = await loadLibrarySkills(ctx, a);
      const loadable = mergeLoadableSkills(mode === "on_demand" ? skills : undefined);
      return {
        _id: a._id,
        name: a.name,
        role: a.role,
        systemPrompt: a.systemPrompt,
        skillsSection: skillsSectionWithInvoked(skills, mode, invoked, library) || undefined,
        ...(loadable.length ? { onDemandSkills: loadable } : {}),
        ...(library.length ? { librarySkills: library } : {}),
        memorySection:
          (await loadMemorySection(ctx, { ...(project ? { projectId: project._id } : {}), agentId: a._id })) || undefined,
      };
    };
    const shaped = usable ? [await shape(usable)] : [];
    return {
      agents: shaped,
      // A personal chat is one agent: the "team" is that agent alone.
      team: shaped,
      projectName: project?.name ?? "",
      history,
      contextSummary: summaries[0]?.summary,
      // The same gauge a project thread shows, from this chat's own messages.
      contextUsage: contextUsage(carriedTokens(undefined, rows.filter((m) => !m.taskId).map((m) => m.content))),
      activeTask: null,
      llmProviders: await loadProviderPool(ctx, { projectId: project?._id, includeOpencode: true }),
    };
  },
});

/** Plan 016: the project's running/queued task, for the router context. */
export const getActiveTask = internalQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    for (const status of ["running", "queued"] as const) {
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      for (const row of rows) {
        if (row.projectId === args.projectId) {
          return { _id: row._id, title: row.title, status: row.status };
        }
      }
    }
    return null;
  },
});

export const getActiveTaskId = internalQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    for (const status of ["running", "queued"] as const) {
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      for (const row of rows) {
        if (row.projectId === args.projectId) {
          return row._id;
        }
      }
    }
    return null;
  },
});

