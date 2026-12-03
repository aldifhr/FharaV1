import { describe, expect, test } from "vitest";
import { explicitTaskCommand, findOfferedTask, hasAskShape, isGoReply, type ChatTaskOffer } from "./intent";
import { buildOfferBrief, requestedFile } from "./offerBrief";
import { offerForReply, planWriteOffer } from "./writeOffer";
import { buildPersonalChatSystem, buildPlanningGuidance, buildChatPersonaLines } from "../prompts/chat";
import { ROLE_PROMPT_TEMPLATES } from "../prompts/rolePrompts.data";

// chat-offer lane: "can you create file index.html" in a project chat was routed to Frontend, which answered
// "I can't write files from this read-only session. Create a task for the worker…" and asked for the stack.
const team = [
  { _id: "cto", name: "CTO", role: "cto" },
  { _id: "fe", name: "Frontend", role: "frontend" },
  { _id: "be", name: "Backend", role: "backend" },
];
const fe = team[1];
const cto = team[0];
const roleOf = (id: string | undefined) => team.find((a) => a._id === id)?.role;
const ASK = "can you create file index.html";

describe("a chat write request produces an offer with a brief", () => {
  test("a named file is a fact; the classifier reads the rest", () => {
    expect(requestedFile(ASK)).toBe("index.html");
    expect(requestedFile("bisa buatkan file index.html?")).toBe("index.html");
    expect(requestedFile("could you add a login page?")).toBeNull();
    expect(buildOfferBrief(ASK)).toBe(ASK);
    expect(buildOfferBrief("   ")).toBeUndefined();
    // A polite ask that names concrete work is no ask shape; a capability
    // question is. Which request is work stays the classifier's read.
    expect(hasAskShape(ASK)).toBe(false);
    expect(hasAskShape("could you add a login page?")).toBe(false);
    expect(hasAskShape("can you be CTO?")).toBe(true);
  });

  test("routed to Frontend: offer assigned to Frontend with a plain HTML brief", () => {
    const write = planWriteOffer({ speaker: fe, isCto: false, addressed: true, team, text: ASK, taskIntent: { kind: "task" }, optionPick: false });
    expect(write.offer).toEqual({
      kind: "implementation",
      assigneeAgentId: "fe",
      brief: ASK,
      // P1a: the routing hint the task inherits (owner, intent, files); the plan line is the model's.
      hint: { source: "offer", role: "frontend", kind: "implementation", files: ["index.html"] },
    });
  });

  test("the reply offers the task only when it spent its whole repo budget", () => {
    const write = planWriteOffer({ speaker: fe, isCto: false, addressed: true, team, text: "tolong rapikan halaman login", taskIntent: { kind: "chat" }, optionPick: false });
    expect(write.offer).toBeNull();
    expect(offerForReply(write, { budgetHit: true })).toEqual({
      kind: "implementation",
      assigneeAgentId: "fe",
      brief: "tolong rapikan halaman login",
      hint: { source: "offer", role: "frontend", kind: "implementation" },
    });
    expect(offerForReply(write, { budgetHit: false })).toBeNull();
  });

  test("the role prompt states the plan and the plain wording", () => {
    const lines = buildPlanningGuidance(fe, { isOrchestrator: false, hasRepoTools: true, taskIntent: { kind: "task", frontend: true, backend: false, testing: false, security: false }, assigneeName: "Frontend" }).join("\n");
    expect(lines).toContain("a one-line plan");
    expect(lines).toContain("Chat can't change files. Want me to create a task for it?");
  });

  test("an auto-created task is reported, not offered again", () => {
    const lines = buildPlanningGuidance(cto, {
      isOrchestrator: true,
      taskIntent: { kind: "task", frontend: true, backend: false, testing: false, security: false },
      assigneeName: "Frontend",
      taskAlreadyCreated: true,
    }).join("\n");
    // The reply opens with this turn's own order (the plan's first step), and the
    // task is reported as a fact: a copied status sentence with no plan is what
    // the user complained about, so the guidance holds no such example.
    expect(lines).toContain("the task already exists with @Frontend as its owner");
    expect(lines).toContain("It is running now: say so as a fact of this turn.");
    expect(lines).toContain("Open the reply with @Frontend");
    expect(lines).not.toContain("I created a task");
    expect(lines).not.toContain("handed it to");
    expect(lines).not.toContain("press the Create task button");
  });

  test("an LLM-classified ask still reports the task that was auto-created", () => {
    const lines = buildPlanningGuidance(cto, {
      isOrchestrator: true,
      taskIntent: { kind: "chat", frontend: false, backend: false, testing: false, security: false },
      assigneeName: "Backend",
      taskAlreadyCreated: true,
    }).join("\n");
    expect(lines).toContain("with @Backend as its owner");
    expect(lines).not.toContain("handed it to Backend");
    expect(lines).not.toContain("use Create task");
    expect(lines).toContain("Never copy a template sentence");
  });

  test("a routed specialist reports an auto-created task even when the intent was ask", () => {
    const lines = buildPlanningGuidance(fe, {
      isOrchestrator: false,
      hasRepoTools: true,
      taskIntent: { kind: "chat", frontend: false, backend: false, testing: false, security: false },
      assigneeName: "Frontend",
      taskAlreadyCreated: true,
    }).join("\n");
    expect(lines).toContain("The task has already been created in this turn");
    expect(lines).not.toContain("Want me to create a task for it");
  });

  test("an auto-created run request does not offer the Create task button again", () => {
    const lines = buildPlanningGuidance(cto, {
      isOrchestrator: true,
      taskIntent: { kind: "task", frontend: false, backend: false, testing: false, security: false, runCommands: ["npm run test"] },
      taskAlreadyCreated: true,
    }).join("\n");
    expect(lines).toContain("the task already exists");
    expect(lines).not.toContain("press the Create task button");
  });

  test("a CTO answer to a capability question offers nothing and hands off to nobody", () => {
    const lines = buildPlanningGuidance(cto, {
      isOrchestrator: true,
      taskIntent: { kind: "chat", frontend: false, backend: false, testing: false, security: false },
    }).join("\n");
    expect(lines).toContain("never mention Create task");
    expect(lines).toContain("genuinely in that teammate's area");
    expect(lines).not.toContain("If user asks for work to be done");
  });

  test("a routed specialist does not ask again when the task was auto-created", () => {
    const lines = buildPlanningGuidance(fe, {
      isOrchestrator: false,
      hasRepoTools: true,
      taskIntent: { kind: "task", frontend: true, backend: false, testing: false, security: false },
      assigneeName: "Frontend",
      taskAlreadyCreated: true,
    }).join("\n");
    expect(lines).toContain("The task has already been created in this turn");
    expect(lines).not.toContain("Want me to create a task for it");
  });
});

describe("'gas' after the offer creates exactly one task", () => {
  const offer = { kind: "implementation", assigneeAgentId: "fe", brief: `Add a plain HTML index.html at the repo root.\n\nRequest: ${ASK}` };
  type Row = { authorType: string; content: string; agentId?: string; voice?: string; taskOffer?: ChatTaskOffer };
  const history = (go: string): Row[] => [
    { authorType: "user", content: ASK },
    { authorType: "agent", content: "Sent to Frontend", voice: "system" },
    { authorType: "agent", agentId: "fe", content: "I'll add a plain HTML index.html at the repo root. Chat can't change files. Want me to create a task for it?", taskOffer: offer },
    { authorType: "user", content: go },
  ];
  test.each(["gas", "lanjut", "yes", "ok"])("%s starts the prefilled brief", (go) => {
    expect(isGoReply(go)).toBe(true);
    const found = findOfferedTask(history(go), roleOf);
    expect(found?.command).toBe(offer.brief);
    expect(found?.assigneeAgentId).toBe("fe");
  });
  test("a used offer starts nothing more", () => {
    const h = history("gas");
    h[2] = { ...h[2], taskOffer: { ...offer, usedTaskId: "t1" } };
    expect(findOfferedTask(h, roleOf)).toBeNull();
  });
});

describe("a greeting does not create an offer", () => {
  test.each(["hi", "hello", "halo"])("%s", (text) => {
    // A greeting is chat and the classifier reads it; the shape is guarded here.
    expect(explicitTaskCommand(text)).toBeNull();
    const write = planWriteOffer({ speaker: fe, isCto: false, addressed: true, team, text, taskIntent: { kind: "chat" }, optionPick: false });
    expect(write.offer).toBeNull();
    expect(offerForReply(write)).toBeNull();
  });
});

describe("prompt text never says 'read-only session'", () => {
  test("chat prompts and role templates", () => {
    const agent = { name: "Frontend", role: "frontend", systemPrompt: ROLE_PROMPT_TEMPLATES.frontend };
    const texts = [
      ...buildChatPersonaLines(agent, "demo", team, "snapshot", true),
      ...buildChatPersonaLines(agent, "demo", team, "snapshot", false),
      ...buildPlanningGuidance(fe, { isOrchestrator: false, hasRepoTools: true, taskIntent: { kind: "chat", frontend: true, backend: false, testing: false, security: false } }),
      ...buildPlanningGuidance(team[0], { isOrchestrator: true, taskIntent: { kind: "task", frontend: true, backend: false, testing: false, security: false } }),
      ...buildPersonalChatSystem(agent, { projectName: "demo", repoSnapshot: "snapshot", repoTools: true }),
      ...Object.values(ROLE_PROMPT_TEMPLATES),
    ].join("\n");
    expect(texts).not.toMatch(/read-only session/i);
    expect(ROLE_PROMPT_TEMPLATES.frontend).toContain("never claim a task was created when none is visible");
    expect(texts).not.toContain("then ask \"Chat can't change files. Want me to create a task for it?\"");
  });
});
