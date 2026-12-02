import { describe, expect, it } from "vitest";
import { ROLES, REVOKED_DEFAULT_CAPABILITIES } from "./lib/roles";
import { AGENT_TOOL_NAMES } from "./lib/toolNames";

describe("role tool defaults (plan 036)", () => {
  it("keeps writes scoped to implementation roles and DevOps infrastructure paths", () => {
    expect(ROLES.cto.defaultTools).not.toContain("write_file");
    expect(ROLES.qa.defaultTools).not.toContain("web_reach");
    expect(ROLES.designer.defaultTools).not.toContain("write_file");
    expect(ROLES.designer.permissions.options).toBe(true);
    for (const key of ["frontend", "backend"] as const) {
      expect(ROLES[key].defaultTools).toContain("write_file");
      expect(ROLES[key].defaultTools).not.toContain("web_reach");
    }
    expect(ROLES.devops.defaultTools).toContain("write_file");
    expect(ROLES.devops.permissions.write).toEqual([".github/**", "Dockerfile*", "docker-compose*", "infra/**"]);
    expect(ROLES.devops.permissions.push).toBe(false);
  });

  it("the growth role may research the web; the CTO stays on the repository", () => {
    expect(ROLES.growth.permissions.web).toBe(true);
    expect(ROLES.growth.defaultTools).toContain("web_reach");
    expect(ROLES.cto.permissions.web).toBe(false);
    expect(ROLES.cto.defaultTools).not.toContain("web_reach");
    for (const key of ["lead", "frontend", "designer", "backend", "devops", "qa"] as const) {
      expect(ROLES[key].permissions.web, key).toBe(false);
      expect(ROLES[key].defaultTools, key).not.toContain("web_reach");
    }
  });

  it("offers only known tool names in the agent editor", () => {
    expect(AGENT_TOOL_NAMES).toContain("web_reach");
    for (const name of AGENT_TOOL_NAMES) {
      expect(["read_file", "write_file", "run_command", "web_reach"]).toContain(name);
    }
  });

  it("the CTO owns the review node and stays read-only", () => {
    expect(ROLES.cto.capabilities).toContain("code-review");
    expect(ROLES.cto.registryCapabilities).toContain("code-review");
    expect(ROLES.cto.permissions.write).toBe(false);
    expect(REVOKED_DEFAULT_CAPABILITIES.cto).not.toContain("code-review");
  });
});
