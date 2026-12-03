/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { syncConversationThread } from "./lib/threadIndex";
import type { Id } from "./_generated/dataModel";

/**
 * Plan 007 (addendum §1-2): the persisted participation model and the
 * registry read models. Invariants protected here:
 *
 *  (a) participation is independent of membership and assignment, persisted,
 *      and idempotent to sync;
 *  (b) the membership + enabled gate the chat engine applied per-request
 *      before this table existed still holds (mirrored by
 *      packages/worker/tests/chatAndTasks.test.ts);
 *  (c) the default selection (preferred -> lead -> first enabled) is
 *      preserved as seeding and as the no-conversation fallback;
 *  (d) registry read models never leak credential fields.
 */

const modules = import.meta.glob("./**/*.ts");

function makeT() {
  return convexTest(schema, modules);
}
type T = ReturnType<typeof makeT>;

async function setup() {
  const t = makeT();
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", {
      name: "P",
      workspacePath: "/tmp/p",
    });
    const leadId = await ctx.db.insert("agents", {
      name: "Lead",
      role: "Software Architect",
      status: "idle",
      isEnabled: true,
    });
    const feId = await ctx.db.insert("agents", {
      name: "Frontend",
      role: "Frontend Engineer",
      status: "idle",
      isEnabled: true,
    });
    const disabledId = await ctx.db.insert("agents", {
      name: "Disabled",
      role: "Backend Engineer",
      status: "idle",
      isEnabled: false,
    });
    const outsiderId = await ctx.db.insert("agents", {
      name: "Outsider",
      role: "Designer",
      status: "idle",
      isEnabled: true,
    });
    return { projectId, leadId, feId, disabledId, outsiderId };
  });
  await t.mutation(api.projects.updateTeam, {
    projectId: ids.projectId,
    agentIds: [ids.leadId, ids.feId, ids.disabledId],
  });
  return { t, ...ids };
}

function participantRows(t: T, conversationId: string) {
  return t.run(async (ctx) =>
    ctx.db
      .query("conversationParticipants")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId as any))
      .collect()
  );
}

describe("ensureForChat: resolve-or-create + seed", () => {
  test("creates a thread with no default participant (O3: To: Team)", async () => {
    const { t, projectId } = await setup();

    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
    });

    const participants = await t.query(api.conversations.getParticipants, {
      conversationId,
    });
    // No CTO default: a message nobody was @mentioned in is routed by System.
    expect(participants).toHaveLength(0);
  });

  test("no CTO default and no migration to the CTO; chat context falls back to a non-CTO agent", async () => {
    const t = makeT();
    const ids = await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" });
      const cto = await ctx.db.insert("agents", { name: "CTO", role: "cto", status: "idle", isEnabled: true });
      const general = await ctx.db.insert("agents", { name: "General", role: "assistant", status: "idle", isEnabled: true });
      const fe = await ctx.db.insert("agents", { name: "Frontend", role: "frontend developer", status: "idle", isEnabled: true });
      return { projectId, cto, general, fe };
    });
    await t.mutation(api.projects.updateTeam, { projectId: ids.projectId, agentIds: [ids.cto, ids.general, ids.fe] });
    const conversationId = await t.mutation(internal.conversations.ensureForChat, { projectId: ids.projectId });
    expect(await t.query(api.conversations.getParticipants, { conversationId })).toHaveLength(0);
    const context = await t.query(internal.chatContext.getContext, { projectId: ids.projectId, conversationId });
    expect(context.agents.map((a: { _id: string }) => a._id)).toEqual([ids.general]);
  });

  test("is idempotent: a second send neither duplicates rows nor conversations", async () => {
    const { t, projectId, leadId } = await setup();

    const first = await t.mutation(internal.conversations.ensureForChat, { projectId });
    const second = await t.mutation(internal.conversations.ensureForChat, { projectId });
    expect(second).toBe(first);

    expect(await participantRows(t, first)).toHaveLength(0);
    const conversations = await t.run(async (ctx) =>
      ctx.db.query("conversations").collect()
    );
    expect(conversations).toHaveLength(1);
    expect(leadId).toBeDefined();
  });

  test("an explicit selection replaces the participant set and soft-leaves the rest", async () => {
    const { t, projectId, leadId, feId } = await setup();

    // Seed the lead first (explicit), then re-select: the replace path must
    // soft-leave the previous participant.
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [leadId],
    });
    await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      conversationId,
      preferredAgentIds: [feId],
    });

    const participants = await t.query(api.conversations.getParticipants, {
      conversationId,
    });
    expect(participants.map((p) => p.agentId)).toEqual([feId]);

    const rows = await participantRows(t, conversationId);
    expect(rows).toHaveLength(2); // history kept, not deleted
    const leftLead = rows.find((r) => r.agentId === leadId);
    expect(typeof leftLead?.leftAt).toBe("number");

    // The chat engine resolves the persisted participants.
    const context = await t.query(internal.chatContext.getContext, {
      projectId,
      conversationId,
    });
    expect(context.agents.map((a) => a._id)).toEqual([feId]);
  });

  test("refuses a conversationId belonging to another project", async () => {
    const { t, projectId } = await setup();
    const otherProjectId = await t.run(async (ctx) =>
      ctx.db.insert("projects", { name: "Other", workspacePath: "/tmp/o" })
    );
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
    });

    await expect(
      t.mutation(internal.conversations.ensureForChat, {
        projectId: otherProjectId,
        conversationId,
      })
    ).rejects.toThrow(/does not belong/);
  });
});

describe("participation gate: membership + enabled", () => {
  test("addParticipant refuses non-members and disabled agents", async () => {
    const { t, projectId, outsiderId, disabledId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
    });

    await expect(
      t.mutation(api.conversations.addParticipant, {
        conversationId,
        agentId: outsiderId,
      })
    ).rejects.toThrow(/not a member/);
    await expect(
      t.mutation(api.conversations.addParticipant, {
        conversationId,
        agentId: disabledId,
      })
    ).rejects.toThrow(/disabled/);
  });

  test("removeParticipant soft-leaves; addParticipant rejoins the same row", async () => {
    const { t, projectId, leadId, feId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [feId],
    });

    await t.mutation(api.conversations.removeParticipant, {
      conversationId,
      agentId: feId,
    });
    expect(
      await t.query(api.conversations.getParticipants, { conversationId })
    ).toHaveLength(0);

    await t.mutation(api.conversations.addParticipant, {
      conversationId,
      agentId: leadId,
    });
    const participants = await t.query(api.conversations.getParticipants, {
      conversationId,
    });
    expect(participants.map((p) => p.agentId)).toEqual([leadId]);

    const rows = await participantRows(t, conversationId);
    expect(rows.filter((r) => r.agentId === leadId)).toHaveLength(1);
    expect(rows.find((r) => r.agentId === leadId)?.leftAt).toBeUndefined();
  });

  test("an empty team seeds nobody and the chat engine selects nobody", async () => {
    const t = makeT();
    const projectId = await t.run(async (ctx) =>
      ctx.db.insert("projects", { name: "P", workspacePath: "/tmp/p" })
    );
    await t.run(async (ctx) =>
      ctx.db.insert("agents", {
        name: "Solo",
        role: "Engineer",
        status: "idle",
      })
    );

    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
    });
    expect(
      await t.query(api.conversations.getParticipants, { conversationId })
    ).toHaveLength(0);

    const withConversation = await t.query(internal.chatContext.getContext, {
      projectId,
      conversationId,
    });
    expect(withConversation.agents).toHaveLength(0);

    // Fallback path: a preferred global agent is still gated by membership.
    const fallback = await t.query(internal.chatContext.getContext, {
      projectId,
    });
    expect(fallback.agents).toHaveLength(0);
  });

  test("a participant disabled after joining stops being selected", async () => {
    const { t, projectId, leadId, feId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [leadId, feId],
    });

    await t.run(async (ctx) => ctx.db.patch(feId, { isEnabled: false }));

    const context = await t.query(internal.chatContext.getContext, {
      projectId,
      conversationId,
    });
    expect(context.agents.map((a) => a._id)).toEqual([leadId]);
  });
});

describe("getContext fallback preserves the historical selection", () => {
  test("no conversationId: preferred first, else the conversational agent", async () => {
    const { t, projectId, leadId } = await setup();

    // Default is the conversational agent; explicit mentions override it.
    const byDefault = await t.query(internal.chatContext.getContext, { projectId });
    expect(byDefault.agents.map((a) => a._id)).toEqual([leadId]);

    const byPreferred = await t.query(internal.chatContext.getContext, {
      projectId,
      preferredAgentIds: [leadId],
    });
    expect(byPreferred.agents.map((a) => a._id)).toEqual([leadId]);
  });
});

describe("clearThread", () => {
  test("deletes this thread's messages and keeps another thread's", async () => {
    const { t, projectId } = await setup();

    const conversationId = await t.mutation(internal.conversations.ensureForChat, { projectId });
    const otherConversationId = await t.run(async (ctx) =>
      ctx.db.insert("conversations", { projectId, kind: "project", status: "active", createdAt: 2 })
    );
    const mine = await t.run(async (ctx) =>
      ctx.db.insert("messages", { projectId, conversationId, authorType: "user", content: "hello" })
    );
    const elsewhere = await t.run(async (ctx) =>
      ctx.db.insert("messages", { projectId, conversationId: otherConversationId, authorType: "user", content: "other thread" })
    );

    const result = await t.mutation(api.conversations.clearThread, { projectId, conversationId });
    expect(result.deletedMessages).toBe(1);

    expect(await t.run(async (ctx) => ctx.db.get(mine))).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get(elsewhere))).not.toBeNull();
  });
});

describe("remove: deleting one project chat", () => {
  test("takes the conversation, messages, participants, summaries and thread row", async () => {
    const { t, projectId, leadId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [leadId],
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(conversationId, { title: "Planning" });
      await ctx.db.insert("messages", { projectId, conversationId, authorType: "user", content: "hello" });
      await ctx.db.insert("conversationParticipants", {
        conversationId,
        projectId,
        agentId: leadId,
        joinedAt: 1,
      });
      await ctx.db.insert("contextSummaries", {
        conversationId,
        projectId,
        summary: "so far",
        lastCompactAt: 1,
        summaryCharCount: 7,
        messageCountBefore: 1,
      });
      await syncConversationThread(ctx, conversationId, { seen: true });
      await ctx.db.insert("agentEvents", { projectId, conversationId, type: "chat.reply", sequence: 1, createdAt: 1 });
      const snapshotId = await ctx.db.insert("contextSnapshots", {
        projectId,
        conversationId,
        callRole: "chat",
        source: "chat",
        sectionStats: [],
        promptTokens: 1,
        toolNames: [],
        skillNames: [],
        memoryIncluded: false,
        historyMessages: 1,
        truncated: false,
        bytes: 1,
        createdAt: 1,
      });
      await ctx.db.insert("contextSnapshotBodies", { snapshotId, sections: [], response: "ok" });
      const boundId = await ctx.db.insert("scheduledTasks", {
        projectId,
        name: "Morning brief",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        target: { kind: "conversation", conversationId, content: "What changed?" },
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("scheduledTaskRuns", { scheduledTaskId: boundId, projectId, fireKey: "k", dueAt: 1, firedAt: 1, status: "dispatched" });
      // A scheduled task that creates tasks is not bound to the chat and stays.
      await ctx.db.insert("scheduledTasks", {
        projectId,
        name: "Nightly",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        target: { kind: "task", command: "check" },
        createdAt: 1,
        updatedAt: 1,
      });
    });
    expect(await t.run((ctx) => ctx.db.get(conversationId))).not.toBeNull();

    expect(await t.mutation(api.conversations.remove, { conversationId })).toEqual({ deleted: true });

    expect(await t.run((ctx) => ctx.db.query("agentEvents").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("contextSnapshots").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("contextSnapshotBodies").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("scheduledTaskRuns").collect())).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.query("scheduledTasks").collect())).map((row) => row.name)).toEqual(["Nightly"]);

    expect(await t.run((ctx) => ctx.db.get(conversationId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
    expect(await participantRows(t, conversationId)).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("contextSummaries").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("threadIndex").collect())).toHaveLength(0);
  });

  test("a reply that lands after the delete is dropped, not stored", async () => {
    const { t, projectId, leadId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [leadId],
    });
    await t.mutation(api.conversations.remove, { conversationId });
    const id = await t.mutation(internal.chatContext.insertAgentMessage, {
      projectId,
      agentId: leadId,
      conversationId,
      content: "late reply",
    });
    expect(id).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
  });

  test("refuses a personal chat and a task's own chat", async () => {
    const { t, projectId, leadId } = await setup();
    const personalId = await t.run(async (ctx) =>
      ctx.db.insert("conversations", { kind: "personal", agentId: leadId, status: "active", createdAt: 1 })
    );
    await expect(t.mutation(api.conversations.remove, { conversationId: personalId })).rejects.toThrow(/project chat/);

    const taskId = await t.run(async (ctx) =>
      ctx.db.insert("tasks", { projectId, title: "T", command: "do it", status: "done" })
    );
    const taskChatId = await t.run(async (ctx) =>
      ctx.db.insert("conversations", { projectId, taskId, status: "active", createdAt: 2 })
    );
    await expect(t.mutation(api.conversations.remove, { conversationId: taskChatId })).rejects.toThrow(/belongs to a task/);
    expect(await t.run((ctx) => ctx.db.get(taskChatId))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(personalId))).not.toBeNull();
  });
});

describe("registry read models (addendum §1)", () => {
  test("listByProject returns members without credential fields", async () => {
    const { t, projectId, leadId, feId, disabledId } = await setup();

    const members = await t.query(api.agents.listByProject, { projectId });
    expect(members.map((m) => m._id)).toEqual([leadId, feId, disabledId]);
    for (const member of members) {
      expect("llmApiKey" in member).toBe(false);
      expect("llmApiKeyEnv" in member).toBe(false);
      expect(member.llmApiKeyConfigured).toBe(false);
    }
  });

  test("getRegistryView joins availability, assignments, and participation", async () => {
    const { t, projectId, leadId, feId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [feId],
    });

    const taskId = await t.run(async (ctx) =>
      ctx.db.insert("tasks", {
        projectId,
        title: "T",
        command: "do it",
        status: "queued",
        assignedAgentIds: [feId],
      })
    );
    const subtaskId = await t.run(async (ctx) =>
      ctx.db.insert("subtasks", {
        taskId,
        projectId,
        key: "s1",
        title: "S",
        description: "d",
        kind: "code_change",
        capability: "code",
        dependencies: [],
        order: 0,
        status: "running",
        assignedAgentId: feId,
        assignedAgentName: "Frontend",
        attempts: 0,
      })
    );
    await t.run(async (ctx) =>
      ctx.db.insert("executions", {
        taskId,
        projectId,
        subtaskId,
        subtaskKey: "s1",
        agentId: feId,
        agentName: "Frontend",
        capability: "code",
        workerId: "w1",
        status: "running",
        attempt: 1,
        createdAt: 1,
      })
    );

    const view = await t.query(api.agents.getRegistryView, { projectId });
    const fe = view.find((a) => a._id === feId);
    expect(fe).toBeDefined();
    if (!fe) return;

    expect(fe.availability).toBe("idle"); // status is owned by the worker lifecycle
    expect(fe.openExecutions).toBe(1);
    expect(fe.assignedSubtasks.map((s) => s.key)).toEqual(["s1"]);
    expect(fe.assignedTasks.map((x) => x.taskId)).toEqual([taskId]);
    expect(fe.activeConversations.map((c) => c.conversationId)).toEqual([
      conversationId,
    ]);
    expect("llmApiKey" in fe).toBe(false);

    const lead = view.find((a) => a._id === leadId);
    expect(lead?.activeConversations).toHaveLength(0);
    expect(lead?.assignedTasks).toHaveLength(0);
  });

  test("a closed conversation no longer counts as participation", async () => {
    const { t, projectId, feId } = await setup();
    const conversationId = await t.mutation(internal.conversations.ensureForChat, {
      projectId,
      preferredAgentIds: [feId],
    });

    await t.mutation(api.conversations.closeConversation, { conversationId });

    const view = await t.query(api.agents.getRegistryView, { projectId });
    expect(view.find((a) => a._id === feId)?.activeConversations).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(conversationId)))?.status).toBe("closed");
  });
});

describe("a project with no agentIds runs with the fixed team", () => {
  test("ensureForChat seeds nobody and chat context still has agents (no 'No enabled agents')", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const cto = await ctx.db.insert("agents", { name: "CTO", role: "cto", status: "idle", isEnabled: true });
      const fe = await ctx.db.insert("agents", { name: "Frontend", role: "frontend", status: "idle", isEnabled: true });
      await ctx.db.insert("agents", { name: "Lead", role: "lead", status: "idle", isEnabled: false });
      const projectId = await ctx.db.insert("projects", { name: "API made", workspacePath: "/tmp/api-made" });
      return { cto, fe, projectId };
    });
    const conversationId = await t.mutation(internal.conversations.ensureForChat, { projectId: ids.projectId });
    const participants = await t.query(api.conversations.getParticipants, { conversationId });
    expect(participants).toHaveLength(0);
    const context = await t.query(internal.chatContext.getContext, { projectId: ids.projectId, conversationId });
    expect(context.agents.map((a: { _id: string }) => a._id)).toEqual([ids.fe]);
    expect((context.team ?? []).map((a: { _id: string }) => a._id).sort()).toEqual([ids.cto, ids.fe].sort());
    // Without a conversation (legacy path) the same default answers.
    const legacy = await t.query(internal.chatContext.getContext, { projectId: ids.projectId });
    expect(legacy.agents.map((a: { _id: string }) => a._id)).toEqual([ids.fe]);
  });
});

describe("plan 041: chat settings live on the thread", () => {
  test("round-trips mode and model, keeps the other field on a partial patch, and refuses task chats", async () => {
    const { t, projectId } = await setup();
    const ids = await t.run(async (ctx) => {
      const providerId = await ctx.db.insert("llmProviders", {
        name: "P", provider: "openai-compatible", model: "m", baseUrl: "http://127.0.0.1",
        priority: 1, weight: 100, createdAt: 1,
      });
      const modelId = await ctx.db.insert("llmModels", {
        providerId, modelId: "m", isAvailable: true, createdAt: 1, updatedAt: 1,
      });
      const conversationId = await ctx.db.insert("conversations", { projectId, status: "active", createdAt: 1 });
      const taskId = await ctx.db.insert("tasks", {
        projectId, title: "t", command: "t", status: "queued", updatedAt: 1,
      });
      const taskConversation = await ctx.db.insert("conversations", { projectId, taskId, status: "active", createdAt: 1 });
      return { modelId, conversationId, taskConversation };
    });

    await t.mutation(api.conversations.setChatSettings, {
      conversationId: ids.conversationId,
      permissionMode: "auto_edits",
      preferredModelRowId: ids.modelId,
    });
    let row = await t.run((ctx) => ctx.db.get(ids.conversationId));
    expect(row?.permissionMode).toBe("auto_edits");
    expect(row?.preferredModelRowId).toBe(ids.modelId);

    await t.mutation(api.conversations.setChatSettings, {
      conversationId: ids.conversationId,
      permissionMode: "supervised",
    });
    row = await t.run((ctx) => ctx.db.get(ids.conversationId));
    expect(row?.permissionMode).toBe("supervised");
    expect(row?.preferredModelRowId).toBe(ids.modelId);

    await expect(
      t.mutation(api.conversations.setChatSettings, {
        conversationId: ids.taskConversation,
        permissionMode: "supervised",
      }),
    ).rejects.toThrow(/project threads/);
  });
});

describe("plan 075: the permission mode is the chat thread's own", () => {
  test("a send stamps the thread's mode and the header query reads it back", async () => {
    const { t, projectId } = await setup();
    const sent = await t.mutation(api.messages.send, {
      projectId,
      content: "add a footer",
      permissionMode: "auto_edits",
    });
    const read = (id: Id<"conversations">) => t.run((ctx) => ctx.db.get(id));
    expect((await read(sent.conversationId as Id<"conversations">))?.permissionMode).toBe("auto_edits");

    // A second send with the same mode leaves the row as it is.
    await t.mutation(api.messages.send, { projectId, content: "and a header", permissionMode: "auto_edits" });
    expect((await read(sent.conversationId as Id<"conversations">))?.permissionMode).toBe("auto_edits");

    // A different pick on the project's thread replaces it.
    await t.mutation(api.messages.send, { projectId, content: "and a nav", permissionMode: "supervised" });
    expect((await read(sent.conversationId as Id<"conversations">))?.permissionMode).toBe("supervised");

    // The composer reads the thread's own choice with its header data.
    expect(
      await t.query(api.conversations.get, { conversationId: sent.conversationId as never })
    ).toMatchObject({ permissionMode: "supervised" });
  });
});

test("plan 043: a chat goal round-trips and an empty goal clears it", async () => {
  const { t, projectId } = await setup();
  const conversationId = await t.run((ctx) => ctx.db.insert("conversations", { projectId, status: "active", createdAt: 1 }));
  const set = await t.mutation(api.conversations.setGoal, { conversationId, goal: "  ship v1  " });
  expect(set.goal).toBe("ship v1");
  expect((await t.run((ctx) => ctx.db.get(conversationId)))?.goal).toBe("ship v1");
  await t.mutation(api.conversations.setGoal, { conversationId, goal: "" });
  expect((await t.run((ctx) => ctx.db.get(conversationId)))?.goal).toBeUndefined();
});

test("plan 049: workspace choice persists and is inherited by tasks from that chat", async () => {
  const { t, projectId } = await setup();
  const conversationId = await t.run((ctx) =>
    ctx.db.insert("conversations", { projectId, status: "active", createdAt: 1 })
  );
  await t.mutation(api.conversations.setChatSettings, { conversationId, workspaceStrategy: "worktree" });
  expect((await t.run((ctx) => ctx.db.get(conversationId)))?.workspaceStrategy).toBe("worktree");

  const taskId = await t.mutation(api.tasks.createFromCommand, {
    projectId,
    conversationId,
    command: "install vite react",
  });
  const task = await t.run((ctx) => ctx.db.get(taskId));
  expect(task?.workspaceStrategy).toBe("worktree");
});
