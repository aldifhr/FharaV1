import { describe, expect, test } from "vitest";
import { isPathWithinOwnership } from "@/utils/ownershipPaths";
import { detectEscalation, isEscalationAllowed } from "@/execution/escalation";

/**
 * Live report: "create vite react apps for DemoApp". The CTO's plan declared
 * the scope `package.json, index.html, vite.config.*, src`, the Frontend wrote
 * `vite.config.js`, and the guard refused it five times — the scope entry is a
 * glob the planner wrote and the permission check accepts, but the ownership
 * check compared plain prefixes. The user's "Widen the scope to this file"
 * answer was recorded and then ignored, so every retry failed identically.
 */

describe("a scope entry is a glob, like the permission check", () => {
  test("an extension glob covers the file it names", () => {
    expect(isPathWithinOwnership("vite.config.js", ["vite.config.*"])).toBe(true);
    expect(isPathWithinOwnership("vite.config.ts", ["vite.config.*"])).toBe(true);
    expect(isPathWithinOwnership("vite.config.js", ["package.json", "index.html", "vite.config.*", "src"])).toBe(true);
    expect(isPathWithinOwnership("vite.config.d.ts", ["vite.config.*"])).toBe(true);
  });

  test("a directory scope still covers everything below it", () => {
    expect(isPathWithinOwnership("src/main.tsx", ["src"])).toBe(true);
    expect(isPathWithinOwnership("src", ["src"])).toBe(true);
    expect(isPathWithinOwnership("index.html", ["index.html"])).toBe(true);
    // A prefix sibling is not inside the scope.
    expect(isPathWithinOwnership("srcs/main.tsx", ["src"])).toBe(false);
    expect(isPathWithinOwnership("src/main.tsx", ["src/app"])).toBe(false);
  });

  test("** spans directories and * stays inside one segment", () => {
    expect(isPathWithinOwnership("src/a/b.ts", ["src/**"])).toBe(true);
    expect(isPathWithinOwnership("src/a/b.ts", ["**/*.ts"])).toBe(true);
    expect(isPathWithinOwnership("src/a/b.md", ["**/*.ts"])).toBe(false);
    expect(isPathWithinOwnership("a/b/c.ts", ["a/*/c.ts"])).toBe(true);
    expect(isPathWithinOwnership("a/b/x/c.ts", ["a/*/c.ts"])).toBe(false);
  });

  test("no scope allows everything; a path outside every entry is refused", () => {
    expect(isPathWithinOwnership("any/file.ts", undefined)).toBe(true);
    expect(isPathWithinOwnership("any/file.ts", [])).toBe(true);
    expect(isPathWithinOwnership("tsconfig.json", ["package.json", "vite.config.*", "src"])).toBe(false);
    expect(isPathWithinOwnership("../outside.ts", ["src"])).toBe(false);
  });
});

describe("an escalation the user allowed does not escalate again", () => {
  const subtask = { key: "scaffold", title: "Scaffold", description: "d", allowedPaths: ["package.json", "src"] };
  const files = [{ filePath: "vite.config.js", newContent: "export default {}" }];

  test("isEscalationAllowed matches the kind and the exact detail", () => {
    expect(isEscalationAllowed([{ kind: "out_of_scope", detail: "vite.config.js" }], "out_of_scope", "vite.config.js")).toBe(true);
    expect(isEscalationAllowed([{ kind: "out_of_scope", detail: "other.js" }], "out_of_scope", "vite.config.js")).toBe(false);
    expect(isEscalationAllowed([{ kind: "dependency", detail: "vite.config.js" }], "out_of_scope", "vite.config.js")).toBe(false);
    // A kind allowed without a detail allows the whole kind.
    expect(isEscalationAllowed([{ kind: "out_of_scope" }], "out_of_scope", "anything.ts")).toBe(true);
  });

  test("detectEscalation refuses, then lets the allowed file through", async () => {
    const refused = await detectEscalation({ subtask, files, currentContent: async () => null });
    expect(refused).toMatchObject({ kind: "out_of_scope", detail: "vite.config.js" });

    const allowed = await detectEscalation({
      subtask,
      files,
      currentContent: async () => null,
      allowed: [{ kind: "out_of_scope", detail: "vite.config.js" }],
    });
    expect(allowed).toBeNull();
  });
});
