import { describe, expect, it } from "vitest";
import { parseDelegation } from "@/utils/json";
import { BudgetTracker } from "@/orchestrator/budget";
import { loadPolicy } from "@/orchestrator/policy";
import { classifyCommand } from "@/orchestrator/classifier";
import {
  evaluateDelegation,
  preventCircularDelegation,
} from "@/orchestrator/delegation";
import type { AgentDefinition } from "@/orchestrator/types";

describe("parseDelegation", () => {
  it("parses delegation recommendation", () => {
    const content = JSON.stringify({
      files: [],
      delegationRecommendation: { targetCapability: "browser-testing", reason: "Need QA", priority: "high" },
      findings: ["Issue 1"],
    });
    const result = parseDelegation(content);
    expect(result?.delegationRecommendation?.targetCapability).toBe("browser-testing");
    expect(result?.findings).toEqual(["Issue 1"]);
  });

  it("returns null when no delegation", () => {
    expect(parseDelegation(JSON.stringify({ files: [] }))).toBeNull();
  });
});

describe("evaluateDelegation branch chains (Phase 3)", () => {
  const developer: AgentDefinition = {
    _id: "dev1",
    name: "Developer",
    role: "developer",
    capabilities: ["frontend-development", "backend-development", "general"],
  };
  const security: AgentDefinition = {
    _id: "sec1",
    name: "Security",
    role: "security",
    capabilities: ["security-audit"],
  };
  const agents = [developer, security];

  const recommending = (capability: string, targetCapability: string) =>
    ({
      agentName: "Agent",
      capability,
      success: true,
      summary: "done",
      delegationRecommendation: {
        targetCapability,
        reason: "needs a specialist",
      },
    }) as any;

  const evaluate = (overrides: Record<string, unknown>) =>
    evaluateDelegation({
      result: recommending("frontend-development", "security-audit"),
      classification: classifyCommand("implement feature"),
      agents,
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      ...overrides,
    } as any);

  it("rejects an A→B→A cycle through the living branch chain", () => {
    const evalRes = evaluate({
      result: recommending("security-audit", "frontend-development"),
      chainCapabilities: ["frontend-development", "security-audit"],
    });
    expect(evalRes.decision).toBe("REJECT");
  });

  it("lets a sibling branch reuse a capability another branch already used", () => {
    // security-audit was delegated elsewhere in the task, but THIS
    // branch's chain does not contain it — the branch chain, not the
    // global already-delegated list, decides circularity.
    const evalRes = evaluate({
      chainCapabilities: ["backend-development"],
      alreadyDelegatedCapabilities: ["security-audit"],
    });
    expect(evalRes.decision).toBe("APPROVE");
    expect(evalRes.targetAgent?._id).toBe("sec1");
  });

  it("measures depth from the branch chain, not a global counter", () => {
    const evalRes = evaluate({
      result: recommending("code-review", "backend-development"),
      chainCapabilities: [
        "frontend-development",
        "security-audit",
        "code-review",
      ],
      // A shallow global counter must NOT rescue a deep branch.
      delegationDepth: 0,
    });
    expect(evalRes.decision).toBe("REJECT");
  });

  it("rejects delegation to an agent already at its concurrency limit", () => {
    const evalRes = evaluate({
      chainCapabilities: ["frontend-development"],
      activeByAgent: new Map([["sec1", 1]]),
    });
    expect(evalRes.decision).toBe("REJECT");
  });

  it("approves when the target agent is below its concurrency limit", () => {
    const evalRes = evaluate({
      chainCapabilities: ["frontend-development"],
      activeByAgent: new Map([["sec1", 0]]),
    });
    expect(evalRes.decision).toBe("APPROVE");
  });

  it("blocks (not loose-fallback) an unservable capability when allowFallback is off", () => {
    const noFallbackBudget = new BudgetTracker({
      ...loadPolicy(),
      allowFallback: false,
    });
    const blocked = evaluate({
      result: recommending("frontend-development", "github"),
      budget: noFallbackBudget,
      chainCapabilities: ["frontend-development"],
    });
    expect(blocked.decision).toBe("BLOCKED");

    // Plan 040 (D8): the default policy has the fallback off too.
    const byDefault = evaluate({
      result: recommending("frontend-development", "github"),
      chainCapabilities: ["frontend-development"],
    });
    expect(byDefault.decision).toBe("BLOCKED");

    const withFallback = evaluate({
      result: recommending("frontend-development", "github"),
      budget: new BudgetTracker({ ...loadPolicy(), allowFallback: true }),
      chainCapabilities: ["frontend-development"],
    });
    expect(withFallback.decision).toBe("APPROVE");
  });

  it("treats an unset allowFallback as false in the delegation path", () => {
    const unset = new BudgetTracker({ ...loadPolicy(), allowFallback: undefined });
    const blocked = evaluate({
      result: recommending("frontend-development", "github"),
      budget: unset,
      chainCapabilities: ["frontend-development"],
    });
    expect(blocked.decision).toBe("BLOCKED");
  });

  it("stops with a reason when critical findings have no writable owner", () => {
    const severe = {
      agentName: "QA",
      capability: "security-audit",
      success: true,
      summary: "audit done",
      findings: [{ severity: "critical", filePath: "apps/api/functions/tasks.ts", description: "missing authz", suggestion: "" }],
    } as any;
    const out = evaluate({
      result: severe,
      classification: classifyCommand("implement feature"),
      planSubtasks: [],
      agents: [],
    });
    expect(out.decision).toBe("BLOCKED");
    expect(out.reason).toContain("no writable fix owner");
  });

  it("preventCircularDelegation reads the branch chain directly", () => {
    expect(
      preventCircularDelegation(
        ["frontend-development", "security-audit"],
        "frontend-development"
      )
    ).toBe(true);
    expect(
      preventCircularDelegation(["frontend-development"], "security-audit")
    ).toBe(false);
    expect(preventCircularDelegation([], "security-audit")).toBe(false);
  });

  it("preventCircularDelegation sees through an alias spelling", () => {
    // A recommendation for "FRONTEND" routes back to frontend-development
    // (routeCapability normalizes it), so the loop must be caught here too.
    expect(preventCircularDelegation(["frontend-development"], "FRONTEND")).toBe(true);
    expect(preventCircularDelegation(["frontend-development"], "frontend")).toBe(true);
    expect(preventCircularDelegation(["QA"], "browser-testing")).toBe(true);
    expect(preventCircularDelegation(["security-audit"], "FRONTEND")).toBe(false);
  });
});

describe("evaluateDelegation selfServe (Phase 4 Step 4.1 — scenario E)", () => {
  const developer: AgentDefinition = {
    _id: "dev1",
    name: "Developer",
    role: "developer",
    capabilities: ["frontend-development", "backend-development"],
  };
  const security: AgentDefinition = {
    _id: "sec1",
    name: "Security",
    role: "security",
    capabilities: ["security-audit"],
  };
  const agents = [developer, security];

  const recommender = (capability: string, targetCapability: string, proposer: AgentDefinition) =>
    evaluateDelegation({
      result: {
        agentName: proposer.name,
        capability,
        success: true,
        summary: "done",
        delegationRecommendation: { targetCapability, reason: "another agent should do this" },
      } as any,
      classification: classifyCommand("implement feature"),
      agents,
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      chainCapabilities: [capability],
      proposer,
    });

  it("REJECTs a proposal the proposer can serve itself (scenario E)", () => {
    // The developer proposes delegating backend work — but the developer
    // already has backend-development among its own capabilities.
    const res = recommender("frontend-development", "backend-development", developer);
    expect(res.decision).toBe("REJECT");
    expect(res.reason).toContain("proposing agent can serve this capability");
  });

  it("matches after normalization (case/whitespace variants)", () => {
    const res = recommender("frontend-development", "Backend-Development ", developer);
    expect(res.decision).toBe("REJECT");
  });

  it("approves when the proposer cannot serve the proposed capability", () => {
    const res = recommender("frontend-development", "security-audit", developer);
    expect(res.decision).toBe("APPROVE");
    expect(res.targetAgent?._id).toBe("sec1");
  });

  it("without a proposer the legacy behaviour is kept (no selfServe REJECT)", () => {
    const res = evaluateDelegation({
      result: {
        agentName: "Developer",
        capability: "frontend-development",
        success: true,
        summary: "done",
        delegationRecommendation: { targetCapability: "backend-development", reason: "another agent" },
      } as any,
      classification: classifyCommand("implement feature"),
      agents,
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
    });
    expect(res.decision).toBe("APPROVE");
  });
});

describe("evaluateDelegation planned capabilities", () => {
  const developer: AgentDefinition = {
    _id: "dev1",
    name: "Developer",
    role: "developer",
    capabilities: ["frontend-development"],
  };
  const qa: AgentDefinition = {
    _id: "qa1",
    name: "QA",
    role: "qa",
    capabilities: ["browser-testing"],
  };

  const classification = {
    ...classifyCommand("implement feature"),
    suggestedCapabilities: ["frontend-development", "browser-testing"],
  } as any;

  const run = (plannedCapabilities?: string[]) =>
    evaluateDelegation({
      result: {
        agentName: "Developer",
        capability: "frontend-development",
        success: true,
        summary: "done",
      } as any,
      classification,
      agents: [developer, qa],
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      plannedCapabilities,
    } as any);

  it("spawns QA when the plan has no QA node", () => {
    const res = run(["frontend-development"]);
    expect(res.decision).toBe("APPROVE");
    expect(res.targetCapability).toBe("browser-testing");
  });

  it("does not spawn browser QA after backend-only work under qaMode=auto (e2e MEDIUM)", () => {
    const backend: AgentDefinition = {
      _id: "be1",
      name: "Backend",
      role: "backend",
      capabilities: ["backend-development"],
    };
    const res = evaluateDelegation({
      result: { agentName: "Backend", capability: "backend-development", success: true, summary: "done" } as any,
      classification: classifyCommand("Tambah helper countGraphemes di src/lib plus unit test."),
      agents: [backend, qa],
      budget: new BudgetTracker({ ...loadPolicy(), qaMode: "auto" }),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      plannedCapabilities: ["backend-development"],
    } as any);
    expect(res.decision).toBe("COMPLETE");
  });

  it("does not spawn a second QA node when the plan already schedules QA", () => {
    // The stored plan has qa-structure-reachability downstream; delegating
    // browser-testing here would run QA twice for the same work.
    const res = run(["frontend-development", "code-review", "browser-testing"]);
    expect(res.decision).toBe("COMPLETE");
    expect(res.targetCapability).toBeUndefined();
  });

  it("does not spawn a second QA node for a planned node spelled \"QA\"", () => {
    // Plan validation only lower-cases a capability ("QA" -> "qa"), and LLMs do
    // emit short names; the deterministic QA heuristic compared the raw string,
    // so it added a second QA node for work the plan already scheduled.
    for (const planned of [["frontend-development", "QA"], ["frontend-development", "Browser Testing"]]) {
      const res = run(planned);
      expect(res.decision).toBe("COMPLETE");
      expect(res.targetCapability).toBeUndefined();
    }
  });

  it("REJECTs an agent recommendation for a capability the plan already schedules", () => {
    // In the smoke run the agent itself recommended browser-testing while the
    // plan already carried a QA node, so the recommendation path had to be
    // suppressed too (not just the deterministic heuristic).
    const res = evaluateDelegation({
      result: {
        agentName: "Developer",
        capability: "frontend-development",
        success: true,
        summary: "done",
        delegationRecommendation: {
          targetCapability: "Browser-Testing",
          reason: "QA should validate the HTML structure",
        },
      } as any,
      classification,
      agents: [developer, qa],
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      plannedCapabilities: ["frontend-development", "browser-testing"],
      proposer: developer,
    } as any);
    expect(res.decision).toBe("REJECT");
    expect(res.reason).toContain("plan already schedules");
    expect(res.targetCapability).toBe("Browser-Testing");
  });

  it("REJECTs a short-name (\"QA\") recommendation when the plan already schedules browser-testing", () => {
    // LLMs do not always emit canonical capability strings; a recommendation
    // for "QA" must still be suppressed against a planned browser-testing
    // node, or a second QA delegation is spawned for work already planned.
    const res = evaluateDelegation({
      result: {
        agentName: "Developer",
        capability: "frontend-development",
        success: true,
        summary: "done",
        delegationRecommendation: {
          targetCapability: "QA",
          reason: "QA should validate the HTML structure",
        },
      } as any,
      classification,
      agents: [developer, qa],
      budget: new BudgetTracker(loadPolicy()),
      previousAgents: [],
      delegationDepth: 0,
      alreadyDelegatedCapabilities: [],
      plannedCapabilities: ["frontend-development", "browser-testing"],
      proposer: developer,
    } as any);
    expect(res.decision).toBe("REJECT");
    expect(res.reason).toContain("plan already schedules");
    expect(res.targetCapability).toBe("QA");
  });
});
