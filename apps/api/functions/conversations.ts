import { query, mutation, internalMutation } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import type { QueryCtx, MutationCtx } from "@fhara/runtime/functions";
import type { Doc, Id } from "@fhara/runtime/data";
import {
  assertConversationAccess,
  assertProjectAccess,
  assertRegistryWriteAccess,
  getAccessibleConversation,
  getViewerId,
} from "./lib/authz";
import { recordAudit } from "./lib/recordAudit";
import { conversationKind, conversationShapeError, isPersonalConversation } from "./lib/conversationShape";
import { projectTeamIds } from "./lib/projectTeam";
import { isSystemLine } from "./lib/systemLine";
import { syncConversationThread } from "./lib/threadIndex";
import { deleteConversationCascade } from "./lib/conversationCascade";
import { permissionModeValidator, type PermissionMode } from "./lib/permissionModes";

/**
 * Plan 007 (addendum §2): conversation participation as a persisted concept,
 * independent of project membership (`projects.agentIds`) and task assignment
 * (`tasks.assignedAgentIds` / `subtasks.assignedAgentId`).
 *
 * A participant must be a project member and enabled — the same gate the chat
 * engine applied per-request before this table existed. Leaving is a soft
 * delete (`leftAt`) so participation history survives.
 */

type Ctx = QueryCtx | MutationCtx;
type WriteCtx = MutationCtx;
type AgentDoc = Doc<"agents">;

/**
 * Default chat selection (mirrored by
 * `packages/worker/tests/chatAndTasks.test.ts`): explicit selection first,
 * then one conversational agent. O3: never the CTO by default; a message
 * with no @mention is routed to its topic owner in chat.ts.
 */
export function selectDefaultChatAgents(
  projectAgentIds: Id<"agents">[] | undefined,
  allAgents: AgentDoc[],
  preferredAgentIds?: Id<"agents">[]
): AgentDoc[] {
  const hasTeam = Boolean(projectAgentIds && projectAgentIds.length > 0);
  const inProject = hasTeam
    ? allAgents.filter((a) => projectAgentIds!.includes(a._id))
    : [];
  const enabled = inProject.filter((a) => a.isEnabled !== false);

  const preferred = preferredAgentIds?.length
    ? enabled.filter((a) => preferredAgentIds.includes(a._id))
    : [];

  if (preferred.length > 0) return preferred;
  if (enabled.length > 0) {
    return [pickConversationalAgent(enabled)];
  }
  return [];
}

/** One conversational agent (O3: no CTO default): Support (the guidance
 * role), General, Researcher, then the first non-CTO teammate. */
function pickConversationalAgent(agents: AgentDoc[]): AgentDoc {
  const support = agents.find((a) => /^support/i.test(a.role));
  if (support) return support;
  const general = agents.find((a) => /^(general|assistant)/i.test(a.role));
  if (general) return general;
  const researcher = agents.find((a) => /^researcher/i.test(a.role));
  if (researcher) return researcher;
  return agents.find((a) => !/^(cto|architect)$/i.test(a.role)) ?? agents[0];
}

/** Active (not left) participant rows of a conversation, oldest join first. */
export async function activeParticipantRows(
  ctx: Ctx,
  conversationId: Id<"conversations">
): Promise<Doc<"conversationParticipants">[]> {
  const rows = await ctx.db
    .query("conversationParticipants")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .collect();
  return rows.filter((row) => row.leftAt === undefined);
}

/** Point-read the project team; deleted agents drop out silently. */
async function loadTeamAgents(ctx: Ctx, project: Doc<"projects">): Promise<AgentDoc[]> {
  const docs = await Promise.all(
    (await projectTeamIds(ctx, project)).map((id) => ctx.db.get(id))
  );
  return docs.filter((a): a is AgentDoc => a !== null);
}

/** Membership + enabled gate. Throws for explicit add/remove; the sync path filters instead. */
function assertAssignable(agent: AgentDoc | null, teamIds: readonly Id<"agents">[]): void {
  if (!agent) throw new Error("Agent not found");
  if (agent.isEnabled === false) {
    throw new Error(`Agent ${agent.name} is disabled`);
  }
  if (!teamIds.includes(agent._id)) {
    throw new Error(`Agent ${agent.name} is not a member of this project's team`);
  }
}

/**
 * Make the participant set exactly `desiredAgentIds` (deduped, member + enabled
 * only): insert missing, rejoin left rows, and soft-leave rows not desired.
 * Idempotent — safe to call on every chat send.
 */
async function syncParticipants(
  ctx: WriteCtx,
  conversationId: Id<"conversations">,
  project: Doc<"projects">,
  team: AgentDoc[],
  desiredAgentIds: Id<"agents">[]
): Promise<void> {
  const assignable = new Map(
    team.filter((a) => a.isEnabled !== false).map((a) => [a._id, a])
  );
  const desired = Array.from(new Set(desiredAgentIds)).filter((id) =>
    assignable.has(id)
  );

  const existing = await ctx.db
    .query("conversationParticipants")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .collect();
  const now = Date.now();
  const desiredSet = new Set(desired);

  for (const row of existing) {
    if (desiredSet.has(row.agentId)) {
      if (row.leftAt !== undefined) {
        await ctx.db.patch(row._id, { leftAt: undefined });
      }
    } else if (row.leftAt === undefined) {
      await ctx.db.patch(row._id, { leftAt: now });
    }
  }

  const present = new Set(existing.map((row) => row.agentId));
  for (const agentId of desired) {
    if (present.has(agentId)) continue;
    await ctx.db.insert("conversationParticipants", {
      conversationId,
      projectId: project._id,
      agentId,
      joinedAt: now,
    });
  }
}

/**
 * The project's own thread: its most recent active conversation that belongs
 * to no task. A caller with only a project id sends into it; a task's thread
 * is never it, and a personal conversation attached to the project stays
 * personal.
 */
async function findActiveConversation(
  ctx: Ctx,
  projectId: Id<"projects">
): Promise<Doc<"conversations"> | null> {
  const rows = await ctx.db
    .query("conversations")
    .withIndex("by_project_and_status", (q) =>
      q.eq("projectId", projectId).eq("status", "active")
    )
    .collect()
    // Plan 039: a personal conversation attached to this project is never
    // the project's own thread (a project send must not post into it).
    .then((all) => all.filter((row) => !isPersonalConversation(row) && !row.taskId));
  if (rows.length === 0) return null;
  return rows.reduce((latest, row) =>
    (row.lastMessageAt ?? row.createdAt) >= (latest.lastMessageAt ?? latest.createdAt)
      ? row
      : latest
  );
}

/**
 * Chat-engine entry point: resolve the thread this send belongs to — the one
 * it names, else the project's own thread, else a new one — and sync the
 * caller's selection into it. An explicit selection replaces the participant
 * set; with no selection the existing participants stand, and a conversation
 * with none seeds the default selection.
 */
export const ensureForChat = internalMutation({
  args: {
    projectId: v.id("projects"),
    conversationId: v.optional(v.id("conversations")),
    preferredAgentIds: v.optional(v.array(v.id("agents"))),
  },
  handler: async (ctx, args): Promise<Id<"conversations">> => ensureChatConversation(ctx, args),
});

/** ensureForChat's logic, callable inside another mutation (messages.send). */
export async function ensureChatConversation(
  ctx: MutationCtx,
  args: {
    projectId: Id<"projects">;
    conversationId?: Id<"conversations">;
    preferredAgentIds?: Id<"agents">[];
    /** Plan 086: the conversation's own default for new tasks. */
    permissionMode?: PermissionMode;
  }
): Promise<Id<"conversations">> {
  const project = await ctx.db.get(args.projectId);
  if (!project) throw new Error("Project not found");

  let conversation = args.conversationId
    ? await ctx.db.get(args.conversationId)
    : null;
  if (conversation && isPersonalConversation(conversation)) {
    throw new Error("Use the personal chat for this conversation");
  }
  if (conversation && conversation.projectId !== args.projectId) {
    throw new Error("Conversation does not belong to this project");
  }
  // A send that names no thread goes to the project's own thread, so a caller
  // with only a project id keeps one conversation; the thread workspace
  // always names its thread.
  if (!conversation) {
    conversation = await findActiveConversation(ctx, args.projectId);
  }
  if (!conversation) {
    const now = Date.now();
    const id = await ctx.db.insert("conversations", {
      projectId: args.projectId,
      kind: "project",
      status: "active",
      createdAt: now,
      lastMessageAt: now,
    });
    await syncConversationThread(ctx, id, { seen: true }); // Paradev B1 thread list
    conversation = (await ctx.db.get(id))!;
  }

  // Plan 086: the composer's mode is this thread's default for new tasks, so
  // the thread keeps the mode it was used in — including the first send, which
  // is where the thread is created. Unchanged writes nothing.
  if (args.permissionMode && conversation.permissionMode !== args.permissionMode) {
    await ctx.db.patch(conversation._id, { permissionMode: args.permissionMode, updatedAt: Date.now() });
  }
  if (args.preferredAgentIds?.length) {
    const team = await loadTeamAgents(ctx, project);
    await syncParticipants(
      ctx,
      conversation._id,
      project,
      team,
      args.preferredAgentIds
    );
  }
  // O3: no default participant (To: Team) and no migration to the CTO; a
  // message nobody was @mentioned in is routed to its topic owner.
  return conversation._id;
}

/**
 * The project of a project/team conversation, after the access check.
 * Participant edits do not apply to a personal conversation: its one
 * participant is its agent, fixed at creation.
 */
async function projectConversationProject(
  ctx: Ctx,
  conversation: Doc<"conversations">
): Promise<Doc<"projects">> {
  if (isPersonalConversation(conversation)) {
    throw new Error("A personal conversation has exactly one agent");
  }
  const { project } = await assertConversationAccess(ctx, conversation);
  if (!project) throw new Error("Conversation has no project");
  return project;
}

/** Shape the browser may see: identity + live state, never credentials. */
function participantView(
  agent: AgentDoc,
  joinedAt: number
) {
  return {
    agentId: agent._id,
    name: agent.name,
    role: agent.role,
    status: agent.status,
    avatarParams: agent.avatarParams,
    isEnabled: agent.isEnabled !== false,
    joinedAt,
  };
}

/**
 * Plan 041: remember the composer's permission mode and model on the thread.
 * Personal and task chats have no project composer, so they are refused. Only
 * supplied fields change; an unset value keeps legacy behaviour.
 */
export const setChatSettings = mutation({
  args: {
    conversationId: v.id("conversations"),
    permissionMode: v.optional(permissionModeValidator),
    preferredModelRowId: v.optional(v.union(v.id("llmModels"), v.null())),
    workspaceStrategy: v.optional(v.union(v.literal("local"), v.literal("worktree"))),
  },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await assertConversationAccess(ctx, conversation);
    if (!conversation.projectId || conversation.taskId) throw new Error("Chat settings are only for project threads");
    await ctx.db.patch(conversation._id, {
      ...(args.permissionMode !== undefined ? { permissionMode: args.permissionMode } : {}),
      ...(args.preferredModelRowId !== undefined ? { preferredModelRowId: args.preferredModelRowId ?? undefined } : {}),
      ...(args.workspaceStrategy !== undefined ? { workspaceStrategy: args.workspaceStrategy } : {}),
      updatedAt: Date.now(),
    });
  },
});

/**
 * Plan 043: a durable goal for this thread. The chat turn builder reads it
 * from the conversation and puts it in the system section, so it steers every
 * reply in the thread. An empty goal clears it.
 */
export const setGoal = mutation({
  args: { conversationId: v.id("conversations"), goal: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await assertConversationAccess(ctx, conversation);
    if (!conversation.projectId || conversation.taskId) throw new Error("Goals are only for project threads");
    const goal = (args.goal ?? "").trim().slice(0, 1000);
    await ctx.db.patch(conversation._id, { goal: goal || undefined, updatedAt: Date.now() });
    return { goal: goal || null };
  },
});

export const getParticipants = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return [];
    await assertConversationAccess(ctx, conversation);
    const rows = await activeParticipantRows(ctx, conversation._id);
    const agents = await Promise.all(rows.map((row) => ctx.db.get(row.agentId)));
    return rows.flatMap((row, index) => {
      const agent = agents[index];
      return agent ? [participantView(agent, row.joinedAt)] : [];
    });
  },
});

export const listByProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const project = await assertProjectAccess(ctx, args.projectId);
    const rows = await ctx.db
      .query("conversations")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .order("desc")
      .take(50);
    return Promise.all(
      rows.filter((row) => !isPersonalConversation(row)).map(async (conversation) => {
        const active = await activeParticipantRows(ctx, conversation._id);
        return { ...conversation, activeParticipantCount: active.length };
      })
    );
  },
});

export const setParticipants = mutation({
  args: {
    conversationId: v.id("conversations"),
    agentIds: v.array(v.id("agents")),
  },
  handler: async (ctx, args): Promise<Id<"conversations">> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    const project = await projectConversationProject(ctx, conversation);
    const team = await loadTeamAgents(ctx, project);
    await syncParticipants(ctx, conversation._id, project, team, args.agentIds);
    return conversation._id;
  },
});

export const addParticipant = mutation({
  args: {
    conversationId: v.id("conversations"),
    agentId: v.id("agents"),
  },
  handler: async (ctx, args): Promise<Id<"conversationParticipants">> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    const project = await projectConversationProject(ctx, conversation);
    const agent = await ctx.db.get(args.agentId);
    assertAssignable(agent, await projectTeamIds(ctx, project));

    const rows = await ctx.db
      .query("conversationParticipants")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .collect();
    const existing = rows.find((row) => row.agentId === args.agentId);
    if (existing) {
      if (existing.leftAt !== undefined) {
        await ctx.db.patch(existing._id, { leftAt: undefined });
      }
      return existing._id;
    }
    return await ctx.db.insert("conversationParticipants", {
      conversationId: conversation._id,
      projectId: project._id,
      agentId: args.agentId,
      joinedAt: Date.now(),
    });
  },
});

export const removeParticipant = mutation({
  args: {
    conversationId: v.id("conversations"),
    agentId: v.id("agents"),
  },
  handler: async (ctx, args): Promise<Id<"conversationParticipants"> | null> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await projectConversationProject(ctx, conversation);
    const rows = await ctx.db
      .query("conversationParticipants")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .collect();
    const row = rows.find(
      (candidate) => candidate.agentId === args.agentId && candidate.leftAt === undefined
    );
    if (!row) return null;
    await ctx.db.patch(row._id, { leftAt: Date.now() });
    return row._id;
  },
});

export const closeConversation = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args): Promise<Id<"conversations">> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await assertConversationAccess(ctx, conversation);
    await ctx.db.patch(conversation._id, {
      status: "closed",
      updatedAt: Date.now(),
    });
    return conversation._id;
  },
});

/**
 * Clear one thread: delete the messages it holds and its context summaries,
 * so the model's memory of this thread resets. Task-linked rows (cards and
 * reports) stay with their task, and every other thread is untouched — a
 * thread's Clear never reaches another thread's history.
 */
export const clearThread = mutation({
  args: { projectId: v.id("projects"), conversationId: v.id("conversations") },
  handler: async (ctx, args): Promise<{ deletedMessages: number }> => {
    await assertProjectAccess(ctx, args.projectId);
    const { conversation } = await getAccessibleConversation(ctx, args.conversationId);
    if (conversation.projectId !== args.projectId) {
      throw new Error("Conversation does not belong to this project");
    }
    if (isPersonalConversation(conversation)) throw new Error("A personal chat is not a project thread");
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .collect();
    let deleted = 0;
    for (const message of messages) {
      // A task's own rows render in the task's thread as well.
      if (message.taskId) continue;
      await ctx.db.delete(message._id);
      deleted += 1;
    }
    const summaries = await ctx.db
      .query("contextSummaries")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .collect();
    for (const summary of summaries) await ctx.db.delete(summary._id);
    await ctx.db.patch(conversation._id, { updatedAt: Date.now() });
    return { deletedMessages: deleted };
  },
});

// ---------------------------------------------------------------------------
// Personal chat (plan 039, PC2): one conversation per agent, no project.
// ---------------------------------------------------------------------------

/** An agent that can hold a personal chat: exists, enabled, not retired. */
async function loadPersonalAgent(ctx: Ctx, agentId: Id<"agents">): Promise<AgentDoc> {
  const agent = await ctx.db.get(agentId);
  if (!agent) throw new Error("Agent not found");
  if (agent.isEnabled === false) throw new Error(`Agent ${agent.name} is disabled`);
  if (agent.retiredAt !== undefined) throw new Error(`Agent ${agent.name} is retired`);
  return agent;
}

/** The caller may use personal chat at all (local mode or signed in). */
async function assertPersonalChatAccess(ctx: Ctx): Promise<string | null> {
  const viewerId = await getViewerId(ctx);
  if (!viewerId) await assertRegistryWriteAccess(ctx);
  return viewerId;
}

/** The active personal conversation of (agent, owner), newest first. */
async function findActivePersonal(
  ctx: Ctx,
  agentId: Id<"agents">,
  ownerId: string | null
): Promise<Doc<"conversations"> | null> {
  const rows = await ctx.db
    .query("conversations")
    .withIndex("by_agent_kind_status", (q) =>
      q.eq("agentId", agentId).eq("kind", "personal").eq("status", "active")
    )
    .collect();
  const mine = rows.filter((row) => (row.ownerId ?? null) === ownerId);
  if (mine.length === 0) return null;
  return mine.reduce((latest, row) => (row.createdAt >= latest.createdAt ? row : latest));
}

async function insertPersonal(
  ctx: WriteCtx,
  agent: AgentDoc,
  ownerId: string | null
): Promise<Id<"conversations">> {
  const now = Date.now();
  const row = {
    kind: "personal" as const,
    agentId: agent._id,
    ...(ownerId ? { ownerId } : {}),
    status: "active" as const,
    createdAt: now,
    updatedAt: now,
  };
  const shapeError = conversationShapeError(row);
  if (shapeError) throw new Error(shapeError);
  const id = await ctx.db.insert("conversations", row);
  // Exactly one participant: the agent (getParticipants keeps working).
  await ctx.db.insert("conversationParticipants", {
    conversationId: id,
    agentId: agent._id,
    joinedAt: now,
  });
  return id;
}

/**
 * Get or create the active personal conversation with one agent.
 * Idempotent: a refresh or a double call returns the same row (FharaRuntime
 * mutations are serializable, so two racing creates resolve to one).
 */
export const getOrCreatePersonal = mutation({
  args: { agentId: v.id("agents") },
  handler: async (ctx, args): Promise<Id<"conversations">> => {
    const ownerId = await assertPersonalChatAccess(ctx);
    const agent = await loadPersonalAgent(ctx, args.agentId);
    const existing = await findActivePersonal(ctx, agent._id, ownerId);
    if (existing) return existing._id;
    return await insertPersonal(ctx, agent, ownerId);
  },
});

/** "New chat": close the active personal conversation and open a fresh one. */
export const startNewPersonal = mutation({
  args: { agentId: v.id("agents") },
  handler: async (ctx, args): Promise<Id<"conversations">> => {
    const ownerId = await assertPersonalChatAccess(ctx);
    const agent = await loadPersonalAgent(ctx, args.agentId);
    const existing = await findActivePersonal(ctx, agent._id, ownerId);
    if (existing) {
      await ctx.db.patch(existing._id, { status: "closed", updatedAt: Date.now() });
    }
    return await insertPersonal(ctx, agent, ownerId);
  },
});

/**
 * Personal chat list: every enabled, non-retired agent with its active
 * personal conversation (if any), last activity and a short preview.
 */
export const listPersonal = query({
  args: {},
  handler: async (ctx) => {
    const ownerId = await assertPersonalChatAccess(ctx);
    const agents = (await ctx.db.query("agents").collect()).filter(
      (a) => a.isEnabled !== false && a.retiredAt === undefined
    );
    const rows = await Promise.all(
      agents.map(async (agent) => {
        const conversation = await findActivePersonal(ctx, agent._id, ownerId);
        let preview: string | null = null;
        if (conversation) {
          // A System line ("Sent to Backend", "Nothing running") is routing/status, not the conversation's summary.
          const recent = await ctx.db
            .query("messages")
            .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
            .order("desc")
            .take(20);
          const last = recent.find((m) => !isSystemLine(m));
          preview = last ? last.content.replace(/\s+/g, " ").trim().slice(0, 120) || null : null;
        }
        const project = conversation?.projectId ? await ctx.db.get(conversation.projectId) : null;
        return {
          agent: {
            _id: agent._id,
            name: agent.name,
            role: agent.role,
            status: agent.status,
            avatarParams: agent.avatarParams,
          },
          conversationId: conversation?._id ?? null,
          lastMessageAt: conversation ? (conversation.lastMessageAt ?? null) : null,
          preview,
          projectName: project?.name ?? null,
        };
      })
    );
    // Recent conversations first, then agents with no chat yet by name.
    return rows.sort((a, b) => {
      const at = a.lastMessageAt ?? 0;
      const bt = b.lastMessageAt ?? 0;
      if (at !== bt) return bt - at;
      return a.agent.name.localeCompare(b.agent.name);
    });
  },
});

/** One conversation's header data, after the access check. */
export const get = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return null;
    const { project } = await assertConversationAccess(ctx, conversation);
    const agent = conversation.agentId ? await ctx.db.get(conversation.agentId) : null;
    const rows = await activeParticipantRows(ctx, conversation._id);
    const agents = await Promise.all(rows.map((row) => ctx.db.get(row.agentId)));
    const participants = rows.flatMap((row, index) => {
      const a = agents[index];
      return a ? [participantView(a, row.joinedAt)] : [];
    });
    return {
      _id: conversation._id,
      kind: conversationKind(conversation),
      status: conversation.status,
      // The thread's name: the user's rename, else the first request that
      // named it (lib/threadTitle.ts), else null for a thread with no name.
      title: conversation.title?.trim() || null,
      agent: agent ? participantView(agent, conversation.createdAt) : null,
      project: project ? { _id: project._id, name: project.name } : null,
      projectAttachedAt: conversation.projectAttachedAt ?? null,
      createdAt: conversation.createdAt,
      lastMessageAt: conversation.lastMessageAt ?? null,
      // Plan 086: the composer's per-thread settings. `permissionMode` is the
      // thread's own choice (null = never chosen), so the web shows exactly
      // what a new task in this thread resolves to.
      permissionMode: conversation.permissionMode ?? null,
      preferredModelRowId: conversation.preferredModelRowId ?? null,
      workspaceStrategy: conversation.workspaceStrategy ?? null,
      participants,
    };
  },
});

/**
 * Attach a project to a personal chat (plan 039 PC4). Once, to a project
 * the caller can access whose team includes the conversation's agent (D2);
 * no detach or switch in v1 (D3). Ids and messages are unchanged and no
 * reply is scheduled: old messages are never re-run. From the next turn on
 * the reply reads project memory, the repo snapshot and read-only repo
 * tools through the conversation row. The client's projectId is only a
 * request: every check runs here.
 */
export const attachProject = mutation({
  args: { conversationId: v.id("conversations"), projectId: v.id("projects") },
  handler: async (ctx, args): Promise<{ attached: boolean; projectId: Id<"projects"> }> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await assertConversationAccess(ctx, conversation);
    if (!isPersonalConversation(conversation)) {
      throw new Error("Only a personal chat can be attached to a project");
    }
    if (conversation.status !== "active") throw new Error("This chat is closed. Start a new chat.");
    if (conversation.projectId === args.projectId) return { attached: false, projectId: args.projectId };
    if (conversation.projectId) {
      const current = await ctx.db.get(conversation.projectId);
      throw new Error(
        `This chat is already attached to ${current?.name ?? "a project"}. Start a new chat to use another project.`
      );
    }
    const project = await assertProjectAccess(ctx, args.projectId);
    const agent = conversation.agentId ? await ctx.db.get(conversation.agentId) : null;
    if (!agent) throw new Error("Agent not found");
    if (agent.isEnabled === false) throw new Error(`Agent ${agent.name} is disabled`);
    if (!(await projectTeamIds(ctx, project)).includes(agent._id)) {
      throw new Error(`Add ${agent.name} to this project's team first`);
    }
    const now = Date.now();
    await ctx.db.patch(conversation._id, { projectId: project._id, projectAttachedAt: now, updatedAt: now });
    await syncConversationThread(ctx, conversation._id, { seen: true });
    const rows = await ctx.db
      .query("conversationParticipants")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .collect();
    for (const row of rows) await ctx.db.patch(row._id, { projectId: project._id });
    await recordAudit(ctx, {
      action: "conversation.attach_project",
      target: agent.name,
      projectId: project._id,
      details: { conversationId: conversation._id },
    });
    return { attached: true, projectId: project._id };
  },
});

/**
 * Delete a personal chat (plan 039): the conversation row, its messages,
 * participant rows and context summaries. Project chats are refused — this
 * is the personal chat's delete, not a project's. Tasks the chat started
 * keep living on their project board; their `conversationId` dangles, which
 * `taskCardConversationId` treats as "no chat". Messages go first so a
 * reply scheduled before the delete claims nothing and no-ops.
 */
export const removePersonal = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args): Promise<{ deleted: boolean }> => {
    await assertPersonalChatAccess(ctx);
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return { deleted: false };
    await assertConversationAccess(ctx, conversation);
    if (!isPersonalConversation(conversation)) {
      throw new Error("Only a personal chat can be deleted here");
    }
    const agent = conversation.agentId ? await ctx.db.get(conversation.agentId) : null;
    // One mutation = one transaction: either the whole chat goes or none of it.
    const { messages } = await deleteConversationCascade(ctx, conversation);
    await recordAudit(ctx, {
      action: "conversation.remove_personal",
      target: agent?.name ?? "personal chat",
      details: { conversationId: conversation._id, messages },
    });
    return { deleted: true };
  },
});

/**
 * Delete one project conversation with everything that belongs to it
 * (lib/conversationCascade.ts: messages, participants, summaries, agent
 * events, context snapshots, scheduled tasks bound to it, the `threadIndex`
 * row). Personal chats (plan 039) and a task's own chat
 * are refused: the first has `removePersonal`, the second lives and dies
 * with its task. Tasks dispatched from the chat keep living on the project
 * board; their `conversationId` dangles, which `taskCardConversationId`
 * treats as "no chat". Messages go first so a reply scheduled before the
 * delete claims nothing and no-ops.
 */
export const remove = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args): Promise<{ deleted: boolean }> => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return { deleted: false };
    await assertConversationAccess(ctx, conversation);
    if (isPersonalConversation(conversation)) {
      throw new Error("Only a project chat can be deleted here");
    }
    if (conversation.taskId) {
      throw new Error("This chat belongs to a task; delete the task instead");
    }
    // One mutation = one transaction: either the whole conversation goes or none of it.
    const { messages } = await deleteConversationCascade(ctx, conversation);
    await recordAudit(ctx, {
      action: "conversation.remove",
      target: conversation.title?.trim() || "project chat",
      projectId: conversation.projectId,
      details: { conversationId: conversation._id, messages },
    });
    return { deleted: true };
  },
});
