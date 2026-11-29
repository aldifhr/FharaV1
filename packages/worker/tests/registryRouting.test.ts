import { describe, expect, it } from "vitest";
import type { AgentDefinition } from "@/types";
import { defaultWriteCapability, offeredCapabilities } from "@/orchestrator/capabilities";
import { routePrimaryAgent } from "@/orchestrator/delegation";
import { classifyCommandSemantic } from "@/orchestrator/semanticClassifier";

/**
 * Plan 019: the owner of a piece of work is an LLM decision over the agent
 * registry. These tests drive the real classifier with a recorded model
 * reply, then route the result through the real `routePrimaryAgent`, so the
 * proof covers the decision AND the routing it produces:
 *
 * - a capability only the registry knows is chosen and routed with no code edit;
 * - a capability nobody declares fails closed to a read-only answer;
 * - a word that looks like another role ("tampilan" = UI) does not decide;
 * - `multi` comes from the model's own concerns, never a domain keyword count;
 * - no model / flag off never picks a role from a keyword table.
 */

const agent = (over: Partial<AgentDefinition> & Pick<AgentDefinition, "_id" | "name" | "role">): AgentDefinition => ({
  isEnabled: true,
  priority: 1,
  ...over,
});

const FRONTEND = agent({
  _id: "a-fe",
  name: "Frontend",
  role: "frontend",
  capabilities: ["frontend-development"],
  priority: 5,
});
const BACKEND = agent({
  _id: "a-be",
  name: "Backend",
  role: "backend",
  capabilities: ["backend-development"],
  priority: 4,
});
const QA = agent({
  _id: "a-qa",
  name: "QA",
  role: "qa",
  capabilities: ["browser-testing", "code-review"],
  priority: 3,
});
/** A role that exists only in this test's registry — nothing in the code knows it. */
const PAYMENTS = agent({
  _id: "a-pay",
  name: "Payments",
  role: "payments-engineer",
  capabilities: ["payments-integration"],
  supportedTools: ["read_file", "write_file"],
  priority: 6,
});

const TEAM = [FRONTEND, BACKEND, QA, PAYMENTS];

const reply = (payload: unknown) => async () => ({ content: JSON.stringify(payload) });

const classify = (command: string, payload: unknown) =>
  classifyCommandSemantic(command, {
    enabled: true,
    capabilities: offeredCapabilities(TEAM),
    complete: reply(payload),
  });

describe("registry-driven role assignment (plan 019)", () => {
  it("offers exactly what the registry declares, de-duplicated", () => {
    expect(offeredCapabilities([FRONTEND, QA, PAYMENTS])).toEqual([
      "frontend-development",
      "browser-testing",
      "code-review",
      "payments-integration",
    ]);
    expect(offeredCapabilities([])).toEqual([]);
  });

  it("chooses and routes a capability only the registry knows", async () => {
    const result = await classify("add the Stripe checkout flow", {
      kind: "code_change",
      capability: "payments-integration",
    });
    expect(result.kind).toBe("code_change");
    expect(result.suggestedCapabilities[0]).toBe("payments-integration");
    expect(result.source).toBe("llm");

    const routing = routePrimaryAgent("add the Stripe checkout flow", result, TEAM);
    expect(routing.primaryAgent?.name).toBe("Payments");
    expect(routing.primaryCapability).toBe("payments-integration");
  });

  it("fails closed when the model invents a capability nobody declares", async () => {
    const result = await classify("add the Stripe checkout flow", {
      kind: "code_change",
      capability: "quantum-routing",
    });
    expect(result.kind).toBe("research");
    expect(result.source).toBe("validator-override");
    expect(result.reasonCode).toBe("CAPABILITY_NOT_OFFERED");
    expect(result.proposedChoice).toBe("code_change");
  });

  it("does not let a domain word decide the owner", async () => {
    // "tampilan" is the UI word the old keyword table routed on; the model
    // read the request (a database query fix) and named Backend.
    const command = "perbaiki tampilan query database yang lambat";
    const result = await classify(command, { kind: "code_change", capability: "backend-development" });
    expect(result.suggestedCapabilities[0]).toBe("backend-development");
    const routing = routePrimaryAgent(command, result, TEAM);
    expect(routing.primaryAgent?.name).toBe("Backend");
  });

  it("takes multi from the model's own two concerns", async () => {
    const result = await classify("add a billing page and a metrics endpoint", {
      kind: "multi",
      capability: "frontend-development",
      concerns: ["a billing page in the frontend", "a metrics endpoint in the backend"],
    });
    expect(result.kind).toBe("multi");
    expect(result.strategy).toBe("dag");
  });

  it("refuses multi that the model cannot back with two concerns", async () => {
    const result = await classify("add a billing page and a metrics endpoint", {
      kind: "multi",
      capability: "frontend-development",
      concerns: ["a billing page in the frontend"],
    });
    // The text layer read one change request, and the model gave one
    // concern: this is a single change, not a DAG.
    expect(result.kind).toBe("code_change");
    expect(result.suggestedCapabilities[0]).toBe("frontend-development");
  });

  it("cannot be upgraded to a change when the user asked for no code change", async () => {
    const result = await classify("jelaskan modul auth, jangan ubah kode", {
      kind: "code_change",
      capability: "backend-development",
    });
    expect(result.kind).toBe("research");
    expect(result.source).toBe("validator-override");
  });

  it("answers read-only when the model is unavailable, never as a change", async () => {
    const result = await classifyCommandSemantic("perbaiki tombol login", {
      enabled: true,
      capabilities: offeredCapabilities(TEAM),
      complete: async () => {
        throw new Error("provider down");
      },
    });
    expect(result.kind).toBe("research");
    expect(result.source).toBe("fallback");
    expect(result.reasonCode).toBe("LLM_INVALID");
  });

  it("keeps the deterministic kind but names no owner when the flag is off", async () => {
    const result = await classifyCommandSemantic("perbaiki tombol login", {
      enabled: false,
      capabilities: offeredCapabilities(TEAM),
      complete: async () => {
        throw new Error("should not be called");
      },
    });
    expect(result.kind).toBe("code_change");
    expect(result.suggestedCapabilities).toEqual([]);
    expect(result.reasonCode).toBe("FLAG_OFF");
    // A write with no decided capability is refused with a reason, even
    // when allowFallback would otherwise pick the top agent.
    const routing = routePrimaryAgent("perbaiki tombol login", result, TEAM, { allowFallback: true });
    expect(routing.primaryAgent).toBeNull();
    expect(routing.unavailableReason).toContain("No capability was decided");
  });

  it("falls back to the registry's writable agent, and to nobody when there is none", () => {
    expect(defaultWriteCapability(TEAM)).toBe("payments-integration");
    expect(defaultWriteCapability([QA])).toBeNull();
  });
});
