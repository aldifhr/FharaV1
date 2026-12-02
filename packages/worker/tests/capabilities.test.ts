import { describe, expect, it } from "vitest";
import {
  capabilitiesOf,
  capabilityForRole,
  routeCapability,
  unroutedReason,
} from "@/orchestrator/capabilities";
import type { AgentDefinition } from "@/orchestrator/types";
import { UNROUTED_CONVERSATION_CAPABILITY } from "@/orchestrator/plannerAgent";

const agents: AgentDefinition[] = [
  {
    _id: "a1",
    name: "Frontend Dev",
    role: "frontend",
    capabilities: ["frontend-development"],
    priority: 1,
  },
  {
    _id: "a2",
    name: "Backend Dev",
    role: "backend",
    capabilities: ["backend-development"],
    priority: 1,
  },
  {
    _id: "a3",
    name: "Reviewer",
    role: "cto",
    capabilities: ["code-review", "architecture"],
    priority: 5,
  },
  {
    _id: "a4",
    name: "Generalist",
    role: "assistant",
    capabilities: ["general"],
    priority: 0,
  },
  {
    _id: "a5",
    name: "Disabled",
    role: "frontend",
    capabilities: ["frontend-development"],
    isEnabled: false,
    priority: 100,
  },
];

describe("capability routing", () => {
  it("routes by exact capability and ignores disabled agents", () => {
    expect(routeCapability("frontend-development", agents)?._id).toBe("a1");
    expect(routeCapability("code-review", agents)?._id).toBe("a3");
  });

  it("infers capabilities from roles", () => {
    expect(capabilityForRole("QA Engineer")).toContain("browser-testing");
    expect(capabilityForRole("Security Auditor")).toContain("security-audit");
    expect(capabilityForRole("Support")).toContain("documentation-support");
  });

  it("uses declared capabilities over role inference", () => {
    expect(capabilitiesOf({ _id: "x", name: "X", role: "frontend", capabilities: ["backend-development"] })).toEqual([
      "backend-development",
    ]);
  });

  it("an undeclared capability routes to nobody, never the CTO", () => {
    expect(routeCapability("database-tuning", agents)).toBeNull();
  });

  it("does not route browser QA to an unrelated backend agent", () => {
    expect(routeCapability("browser-testing", agents)).toBeNull();
  });

  it("never fuzzy-routes the unrouted sentinel to a real agent", () => {
    const lookalike: AgentDefinition[] = [
      { _id: "x", name: "X", role: "custom", capabilities: ["conversation-reply"], isEnabled: true },
    ];
    expect(routeCapability(UNROUTED_CONVERSATION_CAPABILITY, lookalike)).toBeNull();
  });

  it("returns null with no enabled agents", () => {
    expect(
      routeCapability("frontend-development", [
        { _id: "x", name: "X", role: "frontend", isEnabled: false },
      ])
    ).toBeNull();
  });
});

describe("the CTO owns the review node", () => {
  const cto = { _id: "c", name: "CTO", role: "cto", capabilities: ["architecture", "code-review"], priority: 9 };
  const backend = { _id: "b", name: "Backend", role: "backend", capabilities: ["backend-development", "code-review"], priority: 8 };
  const qa = { _id: "q", name: "QA", role: "qa", capabilities: ["browser-testing", "code-review"], priority: 7 };

  it("routes the finished-work review to the CTO, not QA or the implementer", () => {
    expect(routeCapability("code-review", [backend, qa, cto])?._id).toBe("c");
  });

  it("keeps the CTO read-only: code-review does not hand it implementation work", () => {
    expect(
      routeCapability("frontend-development", [
        { _id: "c", name: "CTO", role: "cto", capabilities: ["frontend-development"], priority: 9 },
      ])
    ).toBeNull();
  });
});

describe("capability routing enforces the role's actual tools", () => {
  const cto = { _id: "c", name: "CTO", role: "cto", capabilities: ["shell-execution"], priority: 9 };
  const qa = { _id: "q", name: "QA", role: "qa", capabilities: ["shell-execution", "test-run"], supportedTools: ["run_command"], priority: 7 };
  const backend = { _id: "b", name: "Backend", role: "backend", capabilities: ["shell-execution"], supportedTools: ["run_command"], priority: 3 };

  it("a read-only agent that declares shell-execution is not an owner", () => {
    expect(routeCapability("shell-execution", [cto])).toBeNull();
  });

  it("a verify-only role may own test-run but not shell-execution", () => {
    expect(routeCapability("shell-execution", [qa])).toBeNull();
    expect(routeCapability("test-run", [qa])?._id).toBe("q");
  });

  it("an allowlisted shell role owns shell-execution", () => {
    expect(routeCapability("shell-execution", [cto, qa, backend])?._id).toBe("b");
  });

  it("the reason names the permission that is missing", () => {
    expect(unroutedReason("shell-execution", [cto])).toMatch(/may not run commands/);
  });
});
