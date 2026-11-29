import { describe, expect, it } from "vitest";
import { routeCapability } from "./capabilities";

describe("routeCapability has no last-resort owner", () => {
  const qa = { _id: "qa", name: "QA", role: "qa", capabilities: ["browser-testing"], supportedTools: ["read_file", "run_command"], priority: 9 };
  const backend = { _id: "be", name: "Backend", role: "backend", capabilities: ["backend-api"], supportedTools: ["read_file", "write_file", "run_command"], priority: 3 };
  it("unserved work routes to nobody (BLOCKED, no guess)", () => {
    expect(routeCapability("frontend-development", [qa, backend])).toBeNull();
  });
  it("never routes to a role that may not write", () => {
    expect(routeCapability("frontend-development", [qa])).toBeNull();
  });
});
