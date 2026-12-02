import { describe, expect, it } from "vitest";
import { parseIntentResult, type IntentRoutingContext } from "./intent";
import { buildAnswerGuidance, buildIntentClassifierPrompt, buildReplyFormatGuidance, OPTIONS_GUIDANCE } from "../prompts/chat";
import { actionableRouting, parseRoutingClassification } from "./routingClassification";

const routing: IntentRoutingContext = {
  roles: ["cto", "lead", "frontend", "backend", "devops", "qa", "designer"],
  team: [
    { _id: "be", name: "Backend", role: "backend" },
    { _id: "fe", name: "Frontend", role: "frontend" },
  ],
};

const answer = (owner: unknown, intent = "task") =>
  JSON.stringify({
    intent,
    subtype: intent === "task" ? "implementation" : "other",
    requiresWorkspace: false,
    requiresExecution: intent === "task",
    confidence: 0.9,
    reasoning: "request",
    owner,
  });

describe("lifecycle intents reach their handler", () => {
  it("every lifecycle intent parses", () => {
    for (const intent of ["continue", "pause", "cancel", "status", "approve", "reject"] as const) {
      expect(parseIntentResult(answer(null, intent), routing)?.intent).toBe(intent);
    }
  });

  it("unparseable intents still fall back to null", () => {
    expect(parseIntentResult(answer(null, "explode"), routing)).toBeNull();
  });
});

describe("intent owner: the LLM routing decision is validated before it can dispatch", () => {
  it("accepts a live RoleKey with kind, files and confidence", () => {
    const result = parseIntentResult(
      answer({ role: "frontend", kind: "implementation", files: ["src/a.tsx"], confidence: 0.86 }),
      routing
    );
    expect(result?.owner).toMatchObject({ role: "frontend", kind: "implementation", files: ["src/a.tsx"] });
    expect(actionableRouting(result?.owner)).not.toBeNull();
  });

  it("drops a retired role, an unknown kind and an invalid file list", () => {
    expect(parseIntentResult(answer({ role: "support", kind: "implementation", files: [], confidence: 0.9 }), routing)?.owner).toBeUndefined();
    expect(parseIntentResult(answer({ role: "backend", kind: "magic", files: [], confidence: 0.9 }), routing)?.owner).toBeUndefined();
    expect(parseIntentResult(answer({ role: "backend", kind: "implementation", files: [42], confidence: 0.9 }), routing)?.owner).toBeUndefined();
  });

  it("a null role or low confidence is not actionable (the caller asks the user)", () => {
    expect(actionableRouting(parseRoutingClassification({ role: null, kind: "research", files: [], confidence: 0.9 }))).toBeNull();
    expect(actionableRouting(parseRoutingClassification({ role: "qa", kind: "verification", files: [], confidence: 0.4 }))).toBeNull();
  });

  it("still parses intent when no routing context is supplied", () => {
    expect(parseIntentResult(answer({ role: "backend", kind: "implementation", files: [], confidence: 0.9 }))?.intent).toBe("task");
  });
});

describe("intent classifier prompt: carries one-project context", () => {
  const prompt = buildIntentClassifierPrompt(
    "jangan ubah kode, cuma riset kenapa build lambat setelah deploy",
    { title: "Perbaiki CI", status: "running" },
    {
      roles: routing.roles,
      team: [{ id: "fe", name: "Frontend", role: "frontend" }],
      historyLines: ["User: halo", "Agent: saya cek deploy"],
      contextSummary: "deploy terakhir gagal",
    }
  );

  it("includes the meaning rule, the enum and the message", () => {
    expect(prompt).toContain("Judge by meaning, not by word list");
    expect(prompt).toContain("Picking one of the alternatives the team just offered");
    expect(prompt).toContain("cto|lead|frontend|backend|devops|qa|designer");
    expect(prompt).toContain("jangan ubah kode");
  });

  it("routes browser verification by capability, not by the chat model's guess", () => {
    expect(prompt).toContain("capabilities include browser testing");
    expect(
      buildIntentClassifierPrompt("cek halaman", null, {
        roles: routing.roles,
        team: [{ id: "qa", name: "QA", role: "qa", capabilities: ["browser-testing"] }],
      })
    ).toContain("capabilities=browser-testing");
  });

  it("includes project history, summary and active task", () => {
    expect(prompt).toContain("saya cek deploy");
    expect(prompt).toContain("deploy terakhir gagal");
    expect(prompt).toContain("Perbaiki CI");
  });
});

describe("the reply format: the classifier's reading decides, never a role name or a word list", () => {
  it("carries wantsOptions from the classifier call", () => {
    const asked = JSON.stringify({
      intent: "ask",
      subtype: "recommendation",
      requiresWorkspace: true,
      requiresExecution: false,
      wantsOptions: true,
      confidence: 0.9,
      reasoning: "asked for alternatives",
    });
    expect(parseIntentResult(asked, routing)?.wantsOptions).toBe(true);
    // Absent or false: one recommendation, a question, an explanation.
    expect(parseIntentResult(answer(null, "ask"), routing)?.wantsOptions).toBe(false);
  });

  it("the classifier prompt asks for the flag and keeps it meaning-based", () => {
    const prompt = buildIntentClassifierPrompt("i want to redesign the landing page, give me best option", null, {
      roles: routing.roles,
      team: [{ id: "des", name: "Félix", role: "designer" }],
    });
    expect(prompt).toContain('"wantsOptions":bool');
    expect(prompt).toContain("Set wantsOptions=true when the user asks for alternatives");
  });

  it("one request gets one format, whichever teammate answers it", () => {
    // Same request, answered by the Designer or by anyone else: the format
    // follows the request, not the speaker's role.
    for (const wantsOptions of [true, false]) {
      const format = buildReplyFormatGuidance(wantsOptions);
      const guidance = buildAnswerGuidance("recommendation", wantsOptions);
      if (wantsOptions) {
        expect(format).toBe(OPTIONS_GUIDANCE);
        expect(guidance.join(" ")).toContain("alternatives the user can pick from");
        // The recommendation line must not forbid the block it is asking for.
        expect(guidance.join(" ")).not.toContain("No options block");
      } else {
        expect(format).toContain("Answer in prose");
        expect(format).toContain("Do not output an [options] block");
        expect(guidance.join(" ")).toContain("No options block");
      }
    }
  });
});
