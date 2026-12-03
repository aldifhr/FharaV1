/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import {
  MAX_REPO_TOOL_CALLS,
  TOOL_BUDGET_EXHAUSTED,
  createRepoToolBudget,
} from "./lib/chat/repoTools";
import { SELF_VERIFY_LINE, STRUCTURED_REPLY_SYSTEM, buildHandoffGuidance } from "./lib/prompts/chat";

/**
 * Teammates the CTO hands off to (and agents the user @mentions) get the
 * same read-only repo tools as the CTO, under one shared budget per chat
 * turn. Live bug: the CTO handed "verify the table list literally" to @QA
 * and @Backend, who had no tools and both answered "belum saya cek — saya
 * tidak punya akses".
 */

type Call = { system: string; msgs: { role: string; content: string }[] };
const calls: Call[] = [];
let reply: (call: Call) => string = () => "ok";

const queued = vi.hoisted(() => ({ count: 0 }));

vi.mock("./lib/chat/llm", () => ({
  cheapestChatConfig: async () => ({ baseUrl: "http://llm.test", apiKey: "k", model: "m", provider: "openai-compatible" }),
  resolveConfigFromProviders: async () => ({ baseUrl: "http://llm.test", apiKey: "k", model: "m", provider: "openai-compatible" }),
  completeWithAgent: async (
    system: string,
    msgs: { role: string; content: string }[],
    _config: unknown,
    onChunk?: (c: { content: string; reasoning: string }) => void
  ) => {
    const call = { system, msgs: msgs.map((m) => ({ ...m, content: m.content.replace(/\n\nCurrent time: [^\n]*$/, "") })) /* D4: drop the time tail */ };
    calls.push(call);
    if (system.includes(STRUCTURED_REPLY_SYSTEM.slice(0, 40))) {
      const previous = [...calls].reverse().find((c) => !c.system.includes(STRUCTURED_REPLY_SYSTEM.slice(0, 40)));
      const prose = previous ? reply(previous) : "";
      const roles = ["frontend", "backend", "qa", "designer", "devops", "lead"];
      const handoff = roles
        .filter((role) => prose.toLowerCase().includes(`@${role}`))
        .map((role) => ({ role, instruction: prose.slice(0, 120) }));
      const content = JSON.stringify({ message: prose, handoff });
      onChunk?.({ content, reasoning: "" });
      return { content, reasoning: "", reasoningDurationMs: 0 };
    }
    const content = reply(call);
    onChunk?.({ content, reasoning: "" });
    return { content, reasoning: "", reasoningDurationMs: 0 };
  },
}));
const llmIntent = vi.hoisted(() => ({
  intent: "ask",
  subtype: "research",
  owner: null as null | { role: string; kind: string; files: string[]; confidence: number },
}));
vi.mock("./lib/chat/classify", () => ({
  classifyIntent: async (text: string) => ({
    intent: llmIntent.intent,
    subtype: llmIntent.subtype,
    ...(llmIntent.owner ? { owner: llmIntent.owner } : {}),
    requiresWorkspace: false,
    requiresExecution: false,
    goAhead: ["gas", "lanjut", "ok", "yes", "kerjakan itu"].includes(String(text).trim().toLowerCase()),
    confidence: 1,
    reasoning: "test",
  }),
}));
vi.mock("./lib/chat/repoSnapshot", () => ({ readRepoSnapshot: async () => "" }));
// A stand-in worker: every queued repo tool call is answered at once.
vi.mock("./repoTools", async (importOriginal) => {
  const original = await importOriginal<typeof import("./repoTools")>();
  const { internalQuery, internalMutation } = await import("./_generated/server");
  const { v } = await import("convex/values");
  return {
    ...original,
    enqueue: internalMutation({
      args: { projectId: v.id("projects"), tool: v.string(), args: v.string() },
      handler: async (ctx, args) => {
        queued.count += 1;
        return await ctx.db.insert("repoToolCalls", { ...args, status: "pending", createdAt: Date.now() } as any);
      },
    }),
    get: internalQuery({
      args: { callId: v.id("repoToolCalls") },
      handler: async (ctx, args) => {
        const row = await ctx.db.get(args.callId);
        if (!row) return null;
        const file = "apps/api/functions/schema.ts";
        return row.tool === "read_file"
          ? { status: "done", result: `${file}: 100 bytes, 3 lines\n1: export default defineSchema({`, files: [file] }
          : { status: "done", result: `1 match\n${file}:1: export default defineSchema({`, files: [] };
      },
    }),
  };
});

const modules = import.meta.glob("./**/*.ts");

/** A long specialist reply (pre-O3 this got a CTO wrap-up). */
const LONG_REPLY = (topic: string) =>
  Array.from({ length: 10 }, (_, i) => `Point ${i + 1} about ${topic}: ` + Array.from({ length: 14 }, (_, j) => `detail${i}_${j}`).join(" ") + ".").join("\n");

const GREP = '{"tool":"grep","arguments":{"pattern":"defineTable"}}';

async function setup(opts: { worker: "none" | "new" }) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const mk = (name: string, role: string) => ctx.db.insert("agents", { name, role, status: "idle", isEnabled: true });
    const ctoId = await mk("CTO", "cto");
    const backendId = await mk("Backend", "backend");
    const qaId = await mk("QA", "qa");
    const frontendId = await mk("Frontend", "frontend");
    const projectId = await ctx.db.insert("projects", {
      name: "P",
      workspacePath: "/repo",
      // O3 routing / manual offer assertions (plan 061 opt-out).
      autoCreateChatTasks: false,
      agentIds: [ctoId, backendId, qaId, frontendId],
    });
    if (opts.worker === "new") {
      await ctx.db.insert("workers", {
        workerId: "w1",
        capacity: 1,
        activeTasks: 0,
        status: "online",
        lastHeartbeatAt: Date.now(),
        capabilities: ["repoTools"],
      });
    }
    return { ctoId, backendId, qaId, frontendId, projectId };
  });
  return { t, ...ids };
}

async function ask(t: Awaited<ReturnType<typeof setup>>["t"], projectId: any, content: string, preferredAgentIds?: any[]) {
  const { messageId } = await t.mutation(api.messages.send, { projectId, content, ...(preferredAgentIds ? { preferredAgentIds } : {}) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return await t.run(async (ctx) =>
    ctx.db
      .query("messages")
      .withIndex("by_reply_to", (q) => q.eq("replyToMessageId", messageId as any))
      .collect()
  );
}

const speaker = (call: Call) => /^You are (\w+),/.exec(call.system)?.[1] ?? "?";
const toolResults = (call: Call) => call.msgs.filter((m) => m.content.startsWith("[tool result:")).length;
const callsBy = (name: string) => calls.filter((c) => speaker(c) === name);
const answers = <T extends { voice?: string }>(rows: T[]) => rows.filter((row) => row.voice !== "system");

beforeEach(() => {
  llmIntent.intent = "ask";
  llmIntent.subtype = "research";
  llmIntent.owner = null;
  calls.length = 0;
  queued.count = 0;
  reply = () => "ok";
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// "@CTO" typed: the CTO answers itself, then the roles it @mentions answer
// next (plan 059). Handoff teammates get the same read-only repo tools.
describe("handoff teammates get repo tools", () => {
  test("an @mention inside the CTO's reply pulls the teammate in; the CTO prompt says verify it yourself", async () => {
    const { t, projectId, ctoId, backendId, qaId } = await setup({ worker: "new" });
    reply = (call) => {
      const who = speaker(call);
      const results = toolResults(call);
      if (who === "CTO") return results === 0 ? GREP : "Tabel ada di schema.ts. @Backend tolong cek index users. @QA tolong cek cakupan tesnya.";
      return `${who} sudah meninjau bagiannya.`;
    };
    const replies = await ask(t, projectId, "@CTO tabel apa saja di schema dan apakah index users sudah benar?", [ctoId]);
    expect(answers(replies).map((r) => r.agentId)).toEqual([ctoId, backendId, qaId]);
    expect(callsBy("Backend")[0].system).toContain("brought you into this chat with a handoff");
    expect(callsBy("QA")[0].system).toContain("What the CTO asked you");
    expect(replies[0].toolSteps?.some((s: any) => s.tool === "handoff")).toBe(true);
    expect(callsBy("CTO")[0].system).toContain(SELF_VERIFY_LINE);
    expect(callsBy("CTO")[0].system).toContain("the separate handoff list below");
    expect(queued.count).toBe(1);
  });

  test("a CTO reply with an options block is not followed by handoff teammates", async () => {
    const { t, projectId, ctoId } = await setup({ worker: "new" });
    reply = (call) =>
      speaker(call) === "CTO"
        ? 'Mau yang mana?\n[options]\nA|Sheet|3 tiers|sheet\nB|Cards|Big|bold\n[/options]\n@Backend tolong cek'
        : "should not run";
    const replies = await ask(t, projectId, "@CTO kasih 2 opsi layout pricing", [ctoId]);
    expect(replies.map((r) => r.agentId)).toEqual([ctoId]);
  });

  test("an agent the user @mentions directly gets the tools too", async () => {
    const { t, projectId, qaId } = await setup({ worker: "new" });
    reply = (call) => (toolResults(call) === 0 ? GREP : "Ada 1 match defineSchema.");
    const replies = await ask(t, projectId, "@QA cek defineTable di repo", [qaId]);
    expect(replies.map((r) => r.agentId)).toEqual([qaId]);
    expect(callsBy("QA")[0].system).toContain("## Repo tools");
    expect(queued.count).toBe(1);
  });
});

describe("shared repo tool budget", () => {
  test("at most 2×25 calls across all agents in one turn; the rest answer without tools", async () => {
    const { t, projectId, backendId, frontendId, qaId } = await setup({ worker: "new" });
    reply = (call) => {
      const who = speaker(call);
      const exhausted = call.msgs.at(-1)?.content === TOOL_BUDGET_EXHAUSTED;
      if (who === "Frontend") return "UI chat oke; belum saya cek kodenya.";
      return exhausted ? `${who} selesai.` : GREP;
    };
    // The user @mentions three teammates: they answer in order, one budget.
    const replies = await ask(t, projectId, "@Backend @QA @Frontend tolong nilai desain schema, test, dan UI", [backendId, qaId, frontendId]);
    expect(queued.count).toBe(MAX_REPO_TOOL_CALLS * 2);
    // Backend 25 (its own cap), QA the 25 left, Frontend none.
    expect(Math.max(...callsBy("Backend").map(toolResults))).toBe(MAX_REPO_TOOL_CALLS);
    expect(Math.max(...callsBy("QA").map(toolResults))).toBe(MAX_REPO_TOOL_CALLS);
    const frontendCall = callsBy("Frontend")[0];
    expect(frontendCall.system).not.toContain("## Repo tools");
    expect(frontendCall.system).toContain("You have no repo access and no tools in this reply");
    const frontend = replies.find((r) => r.agentId === frontendId);
    expect(frontend?.content).toBe("UI chat oke; belum saya cek kodenya.");
    expect(frontend?.reasoning).toMatch(/Repo tools off: this turn's shared repo tool budget is used up/);
    expect(replies.find((r) => r.agentId === qaId)?.content).toBe("QA selesai.");
  });

  test("budget helper: per-reply cap and the shared total", () => {
    const budget = createRepoToolBudget();
    expect(budget.capForNextReply()).toBe(25);
    budget.spend(25);
    budget.spend(23);
    expect(budget.capForNextReply()).toBe(2);
    budget.spend(2);
    expect(budget.capForNextReply()).toBe(0);
    expect(budget.used).toBe(50);
  });
});

describe("tools off: structured handoff still reaches the teammate", () => {
  test("a specialty-opinion handoff arrives even with repo tools off", async () => {
    const { t, projectId, ctoId, backendId } = await setup({ worker: "none" });
    reply = (call) => (speaker(call) === "CTO" ? "Belum saya cek. @Backend beri pendapat soal desain tabel log." : "Pendapat Backend: pakai tabel append-only.");
    const replies = await ask(t, projectId, "@CTO desain tabel log bagusnya gimana?", [ctoId]);
    expect(answers(replies).map((r) => r.agentId)).toEqual([ctoId, backendId]);
    expect(callsBy("CTO")).toHaveLength(1);
    expect(callsBy("Backend")).toHaveLength(1);
    expect(callsBy("CTO")[0].system).toContain("do not @mention teammates to check, verify, or grep code");
    expect(callsBy("CTO")[0].system).toContain("suggest restarting the worker or setting the project folder (reason: no online worker)");
    expect(callsBy("CTO")[0].system).not.toContain(SELF_VERIFY_LINE);
  });

  test("handoff guidance lines", () => {
    const team = [
      { _id: "cto", name: "CTO", role: "cto" },
      { _id: "qa", name: "QA", role: "qa" },
    ];
    expect(buildHandoffGuidance(team, "cto", { hasRepoTools: true })).toContain(SELF_VERIFY_LINE);
    expect(buildHandoffGuidance(team, "cto", { hasRepoTools: false, offReason: "project folder not set" }).at(-1)).toMatch(
      /no repo access.*\(reason: project folder not set\)/
    );
  });
});

describe("O3 routing (no @mention): System routes, the owner answers, no CTO wrap-up", () => {
  const SYS = undefined;
  test("a QA question goes to QA: a System line, QA answers with tools, the CTO is never called", async () => {
    const { t, projectId, qaId } = await setup({ worker: "new" });
    llmIntent.owner = { role: "qa", kind: "verification", files: [], confidence: 1 };
    reply = (call) => {
      const who = speaker(call);
      if (who === "QA") return toolResults(call) === 0 ? GREP : "Cakupan tes schema masih tipis: belum ada tes untuk defineTable.";
      return "QA: cakupan tes schema masih tipis.";
    };
    const replies = await ask(t, projectId, "gimana cakupan tes untuk schema kita sekarang?");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, qaId]);
    expect(replies[0]).toMatchObject({ voice: "system", content: "Sent to QA" });
    expect(replies[1].content).toBe("Cakupan tes schema masih tipis: belum ada tes untuk defineTable.");
    const qaFirst = callsBy("QA")[0];
    expect(qaFirst.system).toContain("## Repo tools");
    expect(qaFirst.system).toContain("was routed to you because it is your area");
    expect(callsBy("CTO")).toHaveLength(0);
  });

  test("no CTO summary after a long specialist reply", async () => {
    const { t, projectId, qaId } = await setup({ worker: "new" });
    llmIntent.owner = { role: "qa", kind: "verification", files: [], confidence: 1 };
    const long = LONG_REPLY("coverage");
    reply = (call) => (speaker(call) === "QA" ? (toolResults(call) === 0 ? GREP : long) : "Keputusan: tambah tes dulu.");
    const replies = await ask(t, projectId, "gimana cakupan tes untuk schema kita sekarang?");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, qaId]);
    expect(callsBy("CTO")).toHaveLength(0);
  });

  test("the owner never sees the System line as a transcript line, and a copied one is stripped", async () => {
    const { t, projectId, frontendId } = await setup({ worker: "new" });
    llmIntent.owner = { role: "frontend", kind: "conversation", files: [], confidence: 1 };
    reply = (call) => (speaker(call) === "Frontend" ? "System: Sent to Frontend\n\nHTML is the markup language of the web." : "nothing to add");
    const replies = await ask(t, projectId, "can you ask frontend, what is html");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, frontendId]);
    expect(replies[0].content).toBe("Sent to Frontend");
    expect(replies[1].content).toBe("HTML is the markup language of the web.");
    const first = callsBy("Frontend")[0];
    expect(first.msgs.map((m) => m.content).join("\n")).not.toContain("Sent to");

    // Next turn: the earlier System line stays out of the history too.
    calls.length = 0;
    reply = (call) => (speaker(call) === "Frontend" ? "CSS styles the HTML." : "nothing to add");
    await ask(t, projectId, "can you ask frontend, what is css");
    const transcript = callsBy("Frontend")[0].msgs.map((m) => m.content).join("\n");
    expect(transcript).not.toContain("Sent to");
    expect(transcript).toContain("HTML is the markup language of the web.");
    expect(callsBy("CTO")).toHaveLength(0);
  });

  test("a planning question goes to the CTO", async () => {
    const { t, projectId, ctoId } = await setup({ worker: "new" });
    reply = () => "Fokus ke login dulu.";
    const replies = await ask(t, projectId, "prioritas kita minggu ini apa?");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, ctoId]);
    expect(replies[0].content).toBe("Sent to CTO");
  });

  test("a code question with repo tools off still goes to its owner, never the CTO", async () => {
    const { t, projectId, qaId } = await setup({ worker: "none" });
    llmIntent.owner = { role: "qa", kind: "verification", files: [], confidence: 1 };
    reply = () => "Belum saya cek.";
    const replies = await ask(t, projectId, "apakah fungsi parseConfig sudah dites?");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, qaId]);
    expect(callsBy("CTO")).toHaveLength(0);
  });

  test("'tolong jalankan tes' goes to the CTO first with the Create task offer, never a task", async () => {
    const { t, projectId, ctoId } = await setup({ worker: "new" });
    // nous ignored the plan guidance in live2 3e; the offer must not depend on the wording.
    reply = () => "Rencana: jalankan npm test lewat task, bukan di chat.";
    const replies = await ask(t, projectId, "tolong jalankan tes");
    expect(replies.map((r) => r.agentId)).toEqual([SYS, ctoId]);
    expect(replies[0]).toMatchObject({ voice: "system", content: "Sent to CTO" });
    expect(callsBy("CTO")[0].system).toContain("Create task button under this reply runs `npm run test`");
    expect(callsBy("CTO")[0].system).toContain("Never say you have no shell or terminal access");
    expect(replies[1].taskOffer).toEqual({
      kind: "testing",
      commands: ["npm run test"],
      hint: { source: "offer", kind: "testing" },
    });
    const tasks = await t.run(async (ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(0);
  });

  test("a go reply after a stored run offer starts exactly the detected command", async () => {
    const { t, projectId } = await setup({ worker: "new" });
    reply = () => "Siap.";
    await ask(t, projectId, "tolong jalankan tes");
    await ask(t, projectId, "gas");
    const tasks = await t.run(async (ctx) => ctx.db.query("tasks").collect());
    expect(tasks.map((task) => task.command)).toEqual(["jalankan npm run test"]);
    expect(tasks[0].title).toBe("tolong jalankan tes");
  });
});

// live2 3a/3f: nous labels "tolong audit kode src/" and "cek lebih dalam" as
// task/audit. The pre-route is deterministic: the LLM label never decides it.
describe("pre-route ignores the LLM's audit/review label", () => {
  test("a read-only request the LLM calls task/audit still goes to the specialist; follow-ups go back to it", async () => {
    const { t, projectId, qaId } = await setup({ worker: "new" });
    llmIntent.owner = { role: "qa", kind: "audit", files: [], confidence: 1 };
    llmIntent.intent = "task";
    llmIntent.subtype = "audit";
    reply = (call) => (speaker(call) === "QA" ? "Tes untuk main.js belum ada." : "CTO answered");
    const first = await ask(t, projectId, "tolong audit tes di src/");
    expect(first.map((r) => r.agentId)).toEqual([undefined, qaId]);
    expect(first[0].content).toBe("Sent to QA");
    // The routed reply is chat: no Create task offer on anything.
    expect(first.some((r) => r.taskOffer)).toBe(false);
    for (const followUp of ["cek lebih dalam", "lanjutkan", "detailnya?"]) {
      const replies = await ask(t, projectId, followUp);
      expect(replies.map((r) => r.agentId)).toEqual([undefined, qaId]);
    }
    const tasks = await t.run(async (ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(0);
  });

  test("a change request goes to the CTO first with the Create task offer, never auto-started", async () => {
    const { t, projectId, ctoId } = await setup({ worker: "new" });
    llmIntent.intent = "task";
    llmIntent.subtype = "implementation";
    reply = (call) => (speaker(call) === "CTO" ? "Rencana singkat: @QA menambahkan tes untuk main.js. Klik Create task." : "QA siap.");
    const replies = await ask(t, projectId, "tambahkan tes untuk main.js");
    expect(answers(replies).map((r) => r.agentId)).toEqual([ctoId]);
    const system = replies.filter((r) => r.voice === "system").map((r) => r.content);
    expect(system).toContain("Sent to CTO");
    expect(system.some((line) => line.startsWith("CTO decision:") && line.includes("QA"))).toBe(true);
    expect(answers(replies)[0].taskOffer?.kind).toBe("implementation");
    const tasks = await t.run(async (ctx) => ctx.db.query("tasks").collect());
    expect(tasks).toHaveLength(0);
  });

  // live2: this CTO reply came back empty (taken for narration, nudged twice,
  // then dropped), so no agent message was written for the user's turn.
  test("an @QA handoff in the CTO's audit answer pulls QA in; the CTO answer is kept", async () => {
    const { t, projectId, ctoId, qaId } = await setup({ worker: "new" });
    llmIntent.intent = "task";
    llmIntent.subtype = "audit";
    reply = (call) =>
      speaker(call) === "CTO" ? "Saya cek sendiri. @QA tolong nilai cakupan tesnya." : "Cakupan tes main.js belum ada.";
    const replies = await ask(t, projectId, "@CTO cek kode tes src", [ctoId]);
    expect(answers(replies).map((r) => r.agentId)).toEqual([ctoId, qaId]);
    expect(replies[0].content).toBe("Saya cek sendiri. @QA tolong nilai cakupan tesnya.");
    // One read-before-claim nudge (an audit answered with no read), then the same answer is kept.
    expect(callsBy("CTO")).toHaveLength(2);
    expect(callsBy("QA")).toHaveLength(2);
  });

  test("a CTO reply that only ever announces a check still leaves an agent message", async () => {
    const { t, projectId, ctoId } = await setup({ worker: "new" });
    reply = () => "Saya cek dulu filenya.";
    const replies = await ask(t, projectId, "@CTO cek kode tes src", [ctoId]);
    expect(replies.map((r) => r.agentId)).toEqual([ctoId]);
    expect(replies[0].content).toMatch(/^Belum saya cek — saya belum sempat membaca repo/);
  });

  test("the user typed @CTO: no pre-route; an @QA in the answer is a handoff", async () => {
    const { t, projectId, ctoId, qaId } = await setup({ worker: "new" });
    llmIntent.intent = "task";
    llmIntent.subtype = "audit";
    reply = (call) =>
      speaker(call) === "CTO" ? "Kode tes di src sudah saya baca. @QA tolong nilai cakupannya." : "Belum ada tes untuk main.js.";
    const replies = await ask(t, projectId, "@CTO cek kode tes src", [ctoId]);
    expect(answers(replies).map((r) => r.agentId)).toEqual([ctoId, qaId]);
  });
});


