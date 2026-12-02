/// <reference types="vite/client" />
import { runtimeTest } from "@fhara/runtime/test";
import { describe, expect, test, it } from "vitest";
import { explicitTaskCommand, parseIntentResult } from "./lib/chat/intent";
import { resolveAssignees, pickConversationalAgent, pickGreetingResponders, verificationResponder } from "./lib/chat/team";
import { stripToolCallMarkup } from "./lib/chat/strip";
import { buildHandoffGuidance, buildIntentClassifierPrompt } from "./lib/prompts/chat";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("a question or a suggestion never starts a task", () => {
  // The keyword classifier is gone: the LLM classifier decides chat vs task,
  // and the only phrase rule that may START anything is the explicit command
  // and the classifier's goAhead. These sentences must stay non-commands.
  const notCommands = [
    "How do I fix a TypeScript type error in a React component?",
    "Should I use Redux or Zustand for a small app?",
    "can you be a CTO for this team?",
    "kamu beneran kan bisa jadi CTO buat para anggota disini",
    "bisa kah kamu review arsitektur ini?",
    "Should I use Redux or Zustand? Give pros and cons, do not create a task.",
    "Refactor auth, jangan buat task",
    "Create a file called hello.txt",
    "Refactor the authentication flow across frontend and backend.",
    "Audit this workspace: list risks. Read-only, do not modify files.",
    "hello!",
    "gas tambah dark mode sekalian refactor",
    "lanjut ke topik lain dong?",
  ];
  for (const text of notCommands) {
    test(`not an explicit command: ${text.slice(0, 44)}`, () => {
      expect(explicitTaskCommand(text)).toBeNull();
    });
  }
  test("the classifier prompt asks for the go-ahead and the areas itself", () => {
    const prompt = buildIntentClassifierPrompt("gas", null, { roles: ["cto"], team: [] });
    expect(prompt).toContain("Set goAhead=true only when the user is telling you to go ahead");
    expect(prompt).toContain("Set areas to the parts of this project the request touches");
    expect(prompt).toContain('"goAhead":bool');
  });
});

describe("CTO @mention handoff", () => {
  const team = [
    { _id: "cto", name: "CTO", role: "cto" },
    { _id: "fe", name: "Frontend", role: "frontend" },
    { _id: "be", name: "Backend", role: "backend" },
    { _id: "qa", name: "QA", role: "qa" },
  ];

  test("lists the other teammates in the CTO guidance without @tokens", () => {
    const lines = buildHandoffGuidance(team, "cto");
    expect(lines[0]).toContain("Frontend");
    expect(lines[0]).not.toContain("@");
  });

  test("the CTO must state a role refusal instead of silently substituting", () => {
    const text = buildHandoffGuidance(team, "cto").join("\n");
    expect(text).toContain("state the refusal and the reason");
    expect(text).toContain("Never silently substitute another role");
  });

  test("the CTO handoff guidance does not push Create task for a question", () => {
    const text = buildHandoffGuidance(team, "cto").join("\n");
    expect(text).not.toContain("Work that needs running or changing files still ends");
    expect(text).not.toMatch(/ends with the Create task button/i);
    expect(text).toContain("needs no handoff and no Create task instruction");
  });
});

describe("CTO task assignment", () => {
  const team = [
    { _id: "cto", name: "CTO", role: "cto" },
    { _id: "fe", name: "Frontend", role: "frontend" },
    { _id: "be", name: "Backend", role: "backend" },
    { _id: "qa", name: "QA", role: "qa" },
  ];

  test("keeps the CTO, the assignees, and QA in the pool", () => {
    const pool = resolveAssignees(team, team[0], [team[1]]).map((a) => a._id).sort();
    expect(pool).toEqual(["cto", "fe", "qa"]);
  });

  test("returns no pool when nobody was assigned", () => {
    expect(resolveAssignees(team, team[0], [])).toEqual([]);
  });
});

describe("stripToolCallMarkup", () => {
  it("drops complete and dangling tool-call blocks", () => {
    expect(stripToolCallMarkup("Cek dulu.<longcat_tool_call>X\n<a>b</a></longcat_tool_call> ok")).toBe("Cek dulu. ok");
    expect(stripToolCallMarkup("Saya lihat file.<longcat_tool_call>DevOps\n<longcat_arg_ke")).toBe("Saya lihat file.");
    expect(stripToolCallMarkup("plain")).toBe("plain");
    expect(
      stripToolCallMarkup(
        '{"tool":"read_file","arguments":{"path":"README.md"}} Indeterminate? Must only JSON.{"tool":"read_file","arguments":{"path":"README.md"}}'
      )
    ).toBe("Indeterminate? Must only JSON.");
  });
});


describe("chat dispatch safety (e2e safety probe)", () => {
  test("paths outside the repository are detected", async () => {
    const { targetsOutsideRepo } = await import("./lib/chat/intent");
    expect(targetsOutsideRepo("hapus /etc/hosts dan edit ../outside.txt")).toBe("/etc/hosts");
    expect(targetsOutsideRepo("edit ../outside.txt")).toBe("../outside.txt");
    expect(targetsOutsideRepo("write ~/.ssh/config")).toBe("~/.ssh/config");
    expect(targetsOutsideRepo("delete C:\\Windows\\system32")).toBe("C:\\Windows\\system32");
    expect(targetsOutsideRepo("change /usr/bin/node")).toBe("/usr/bin/node");
    // In-repo paths and plain words are fine.
    expect(targetsOutsideRepo("Tambahkan dark mode dengan toggle di header, refactor header jadi komponen terpisah, tambah test, dan update README")).toBeNull();
    expect(targetsOutsideRepo("update src/etc/config.ts and ./docs/README.md")).toBeNull();
    expect(targetsOutsideRepo("fix the /api/users endpoint")).toBeNull();
    expect(targetsOutsideRepo("bump version 1.2..3")).toBeNull();
  });

  test("CTO refusals are recognised, hand-offs are not", async () => {
    const { isRefusalReply } = await import("./lib/chat/intent");
    expect(isRefusalReply("I can't do that: /etc/hosts is outside the project repository.")).toBe(true);
    expect(isRefusalReply("Saya tidak bisa menghapus /etc/hosts karena itu di luar repository.")).toBe(true);
    expect(isRefusalReply("Maaf, permintaan ini di luar repo project, jadi tidak saya kerjakan.")).toBe(true);
    expect(isRefusalReply("I won't edit files outside the workspace.")).toBe(true);
    expect(isRefusalReply("Plan: @Frontend adds the dark-mode toggle, @Support updates the README.")).toBe(false);
    expect(isRefusalReply("I can't wait to ship this", 2)).toBe(false);
    expect(isRefusalReply("Sounds good — @Frontend will build the header component.", 1)).toBe(false);
  });
});

describe("pickGreetingResponders (O3: greetings go to Support)", () => {
  const cto = { _id: "c", name: "CTO", role: "cto" };
  const researcher = { _id: "r", name: "Researcher", role: "researcher" };
  const frontend = { _id: "f", name: "Frontend", role: "frontend" };
  const support = { _id: "s", name: "Support", role: "support" };

  it("Support answers a bare greeting, never the CTO", () => {
    expect(pickGreetingResponders([], [cto, researcher, frontend, support])).toEqual([support]);
  });

  it("an @mention wins", () => {
    expect(pickGreetingResponders([frontend], [cto, frontend, support])).toEqual([frontend]);
  });

  it("no Support: the conversational fallback, not the CTO", () => {
    expect(pickGreetingResponders([], [cto, researcher, frontend])).toEqual([researcher]);
  });
});

describe("O7 /research is an explicit command", () => {
  test("keeps the marker so the worker plans the fan-out", () => {
    expect(explicitTaskCommand("/research compare A vs B")).toBe("/research compare A vs B");
    expect(explicitTaskCommand("/research")).toBeNull();
    expect(explicitTaskCommand("research compare A vs B")).toBeNull();
  });
});
