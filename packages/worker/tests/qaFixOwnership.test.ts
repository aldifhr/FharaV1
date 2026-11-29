/**
 * A QA failure that names no file still gets an owner. Live run
 * "create vite react apps for DemoApp" (2026-11-29): the structural check
 * "Page body is empty" carried no path, `pickFixOwner` matched nothing, the QA
 * loop stopped as "unowned" and the task failed with "No implementer agent owns
 * the code behind these QA failures" — three times, after the plan had already
 * added its own fix nodes.
 *
 * The owner rule now answers it: the one UI implementer when the plan has one,
 * else the implementer whose scope claims a file the run changed. A finding
 * that names a file nothing claims still stays unowned.
 */
import { describe, expect, it } from "vitest";
import { decideFixOwner, type FixNeededFacts } from "@/orchestrator/decisionEngine";
import { qaFindings } from "@/services/runner/setup";
import { ROLES } from "@/api/functions/lib/roles";
import type { AgentDefinition, PlanSubtask } from "@/types";
import type { NodeOutcome, SchedulerResult } from "@/scheduler/dagScheduler";
import type { ReviewFinding } from "@/utils/json";

function fixed(role: keyof typeof ROLES, id: string = role): AgentDefinition {
  return {
    _id: id,
    name: ROLES[role].label,
    role,
    capabilities: [...ROLES[role].capabilities],
    supportedTools: [...ROLES[role].defaultTools],
    priority: ROLES[role].priority,
    isEnabled: true,
  };
}

const team = [fixed("frontend"), fixed("qa"), fixed("cto")];

function codeChange(key: string, order: number, allowedPaths?: string[]): PlanSubtask {
  return {
    key,
    title: key,
    description: "",
    kind: "code_change",
    capability: "frontend-development",
    dependencies: [],
    order,
    ...(allowedPaths ? { allowedPaths } : {}),
  };
}

const APP_SCOPE = ["package.json", "index.html", "vite.config.*", "src"];
const SCAFFOLD = codeChange("scaffold-demoapp", 0, APP_SCOPE);
const FIX_RENDERING = codeChange("fix-rendering", 1, APP_SCOPE);
const REPAIR = codeChange("repair-empty-body", 2, APP_SCOPE);
const QA: PlanSubtask = {
  key: "qa",
  title: "Validate HTML and browser reachability",
  description: "",
  kind: "qa",
  capability: "browser-testing",
  dependencies: ["scaffold-demoapp"],
  order: 3,
};

type Check = { label: string; status: string; details?: string; filePath?: string };

function qaRun(checks?: Check[], error = "QA failed: structural check: Page body is empty"): SchedulerResult {
  const outcome: NodeOutcome = {
    status: "failed",
    error,
    ...(checks ? { meta: { checks } } : {}),
  };
  return { status: "failed", failed: ["qa"], outcomes: new Map([["qa", outcome]]) };
}

const structural: Check = { label: "structural check", status: "failed", details: "Page body is empty" };

function decide(
  findings: ReviewFinding[],
  nodes: PlanSubtask[] = [SCAFFOLD, QA],
  extra: Partial<FixNeededFacts> = {}
) {
  const facts: FixNeededFacts = {
    stage: "qa",
    round: 0,
    maxRounds: 2,
    findings,
    nodes,
    writerByKey: new Map(),
    agents: team,
    ...extra,
  };
  return decideFixOwner({ kind: "fix_needed", facts }, (base) => base);
}

describe("a QA failure that names no file", () => {
  it("keeps an empty path: who fixes it is the owner rule's question", () => {
    const findings = qaFindings(qaRun([structural]), [QA]);
    expect(findings).toHaveLength(1);
    expect(findings[0].filePath).toBe("");
    expect(findings[0].description).toBe("QA structural check: Page body is empty");
  });

  it("with one implementer, the loop spawns the fix for it", () => {
    const next = decide(qaFindings(qaRun([structural]), [QA]));
    expect(next.kind).toBe("spawn_fix");
    if (next.kind !== "spawn_fix") return;
    expect(next.agent._id).toBe("frontend");
    expect(next.ownerNodeKey).toBe("scaffold-demoapp");
    expect(next.nodes[0].allowedPaths).toEqual(APP_SCOPE);
  });

  it("with several implementers, the owner is the one whose scope claims a changed file", () => {
    const next = decide(qaFindings(qaRun([structural]), [QA]), [SCAFFOLD, FIX_RENDERING, REPAIR, QA], {
      claimPaths: ["package.json", "index.html", "vite.config.js", "src/main.jsx", "src/App.jsx"],
      // The loop's own earlier fix nodes are never implementer candidates.
      isFixNode: (key) => key === "fix-rendering" || key === "repair-empty-body",
    });
    expect(next.kind).toBe("spawn_fix");
    if (next.kind !== "spawn_fix") return;
    expect(next.ownerNodeKey).toBe("scaffold-demoapp");
  });

  it("with several implementers and nothing changed, it stays unowned", () => {
    const nodes = [SCAFFOLD, FIX_RENDERING, REPAIR, QA];
    expect(decide(qaFindings(qaRun([structural]), [QA]), nodes, { claimPaths: [] })).toEqual({
      kind: "block",
      reason: "unowned",
    });
  });

  it("keeps the file a check already names", () => {
    const findings = qaFindings(qaRun([{ ...structural, filePath: "src/App.jsx" }]), [QA]);
    expect(findings[0].filePath).toBe("src/App.jsx");
    expect(decide(findings).kind).toBe("spawn_fix");
  });

  it("a named file no scope claims stays unowned, never a guess", () => {
    const findings = qaFindings(qaRun([{ ...structural, filePath: "apps/api/server.ts" }]), [QA]);
    expect(decide(findings, [SCAFFOLD, QA], { claimPaths: ["package.json"] })).toEqual({
      kind: "block",
      reason: "unowned",
    });
  });
});
