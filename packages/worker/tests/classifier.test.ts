import { describe, expect, it } from "vitest";
import { classifyCommand } from "@/orchestrator/classifier";

/**
 * Plan 019: the deterministic text layer decides the task KIND and its
 * concerns, and it names no role. Which capability — and so which agent —
 * does the work is an LLM decision over the agent registry
 * (`orchestrator/semanticClassifier`), never a keyword table. These tests
 * pin that boundary: a change request carries no capability, and a read-only
 * task carries only the protocol capabilities.
 */
describe("classifier", () => {
  it("reads a greeting as the uncertain read-only default, never from a word list", () => {
    const result = classifyCommand("hello");
    expect(result.kind).toBe("research");
    expect(result.strategy).toBe("single");
    expect(result.uncertain).toBe(true);
    expect(result.suggestedCapabilities).toEqual(["research", "code-review"]);
  });

  it("detects read-only audits", () => {
    const result = classifyCommand("audit the authentication flow for security issues");
    expect(result.kind).toBe("audit");
    expect(result.strategy).toBe("single");
    expect(result.suggestedCapabilities).toEqual(["code-review"]);
  });

  it("detects questions without change verbs", () => {
    const result = classifyCommand("how does the approval flow work?");
    expect(result.kind).toBe("research");
    expect(result.suggestedCapabilities).toEqual(["research", "code-review"]);
  });

  it("classifies a multi-domain request as a change without naming the owners", () => {
    const result = classifyCommand(
      "add a billing page in the frontend and create a new API endpoint on the backend"
    );
    expect(result.kind).toBe("code_change");
    expect(result.strategy).toBe("single");
    // The split into several subtasks and their owners is the model's call;
    // a keyword table must never decide it.
    expect(result.suggestedCapabilities).toEqual([]);
    expect(result.uncertain).toBeUndefined();
  });

  it("defaults change requests to focused implementation", () => {
    const result = classifyCommand("fix the button label in app/page.tsx");
    expect(result.kind).toBe("code_change");
    expect(result.strategy).toBe("single");
    expect(result.suggestedCapabilities).toEqual([]);
  });

  it("names no role for a change request in any domain", () => {
    const requests = [
      "Create plan-tone-check.txt containing exactly one line: Plan tone check",
      "Write sprint notes to notes.md",
      "Create seed-data.json with two records",
      "Create structure-check-9d31.html with a heading",
      "Add a timer to app.js",
      "redesign the pricing layout",
      "Update the GitHub Actions workflow to cache dependencies",
      "Fix the Dockerfile build stage",
      "Create api/notes.md documenting the new endpoint",
      "Create frontend/notes.md describing the new component",
      "rename getUser to fetchUser in src/api/users.ts",
    ];
    for (const request of requests) {
      const result = classifyCommand(request);
      expect({ request, kind: result.kind }).toEqual({ request, kind: "code_change" });
      expect({ request, capabilities: result.suggestedCapabilities }).toEqual({
        request,
        capabilities: [],
      });
    }
  });

  it("marks an unreadable request as uncertain so a model may still decide", () => {
    const result = classifyCommand(
      "Implementa la validación del correo en el formulario de registro"
    );
    expect(result.kind).toBe("research");
    // Not a read-only signal: the deterministic layer simply could not read
    // the request, so the LLM classifier may still classify it as a change.
    expect(result.uncertain).toBe(true);
  });

  it("keeps a confident read-only task read-only", () => {
    const result = classifyCommand("how does the DAG scheduler retry failed nodes?");
    expect(result.kind).toBe("research");
    expect(result.uncertain).toBeUndefined();
  });

  describe("questions about a change vs change requests (Indonesian)", () => {
    it.each([
      "Kenapa API ini menggunakan Convex?",
      "Kenapa kita perlu refactor taskRunner?",
      "Apakah sebaiknya pindah ke postgres?",
      "why did we switch to runtime?",
    ])("treats %s as research", (text) => {
      expect(classifyCommand(text).kind).toBe("research");
    });

    it.each([
      "tolong tambah tombol logout di navbar",
      "Kenapa lambat? ganti ke postgres",
      "can you fix the login button?",
      "update modal explain di halaman settings",
      "hapus komponen lama di app/page.tsx",
    ])("treats %s as a change request", (text) => {
      expect(classifyCommand(text).kind).not.toBe("research");
    });
  });
});
