import { describe, expect, it } from "vitest";
import { classifyCommand } from "@/orchestrator/classifier";
import { applyPlanningHints, buildPlanningPrompt, createPlan, ensureRequiredSubtasks, heuristicPlan, parsePlanDue, qaScope } from "@/orchestrator/planner";
import type { AgentDefinition, ExecutionPlan } from "@/orchestrator/types";
import type { TaskLlmResolver } from "@/llm/resolver";
import { loadPolicy } from "@/orchestrator/policy";
import { listWorkspaceLayout } from "@/utils/workspaceLayout";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as nodePath from "node:path";

const policy = loadPolicy();

const frontend: AgentDefinition = {
  _id: "f",
  name: "Frontend",
  role: "frontend",
  capabilities: ["frontend-development"],
};
const backend: AgentDefinition = {
  _id: "b",
  name: "Backend",
  role: "backend",
  capabilities: ["backend-development"],
};
const reviewer: AgentDefinition = {
  _id: "r",
  name: "Reviewer",
  role: "cto",
  capabilities: ["code-review", "architecture"],
};
const qa: AgentDefinition = {
  _id: "q",
  name: "QA",
  role: "qa",
  capabilities: ["browser-testing"],
};
const shell: AgentDefinition = {
  _id: "sh",
  name: "Shell",
  role: "devops",
  capabilities: ["devops", "shell-execution"],
};

describe("planner", () => {
  it("parsePlanDue: ISO dates survive, junk and past dates are dropped (plan 063)", () => {
    const now = Date.parse("2026-11-17T10:00:00");
    const day = Date.parse("2026-11-20T12:00:00");
    // A bare date is noon local, so the calendar day is stable everywhere.
    expect(parsePlanDue("2026-11-20", now)).toBe(Date.parse("2026-11-20T12:00:00"));
    expect(parsePlanDue("2026-11-20T17:30", now)).toBe(Date.parse("2026-11-20T17:30:00"));
    expect(parsePlanDue(" 2026-11-20 ", now)).toBe(day);
    expect(parsePlanDue(Date.parse("2026-11-20T12:00:00"), now)).toBe(Date.parse("2026-11-20T12:00:00"));
    // Junk, prose and the past (beyond a day of slack) never become a due date.
    expect(parsePlanDue("next Friday", now)).toBeUndefined();
    expect(parsePlanDue("2026-13-45", now)).toBeUndefined();
    expect(parsePlanDue("", now)).toBeUndefined();
    expect(parsePlanDue(null, now)).toBeUndefined();
    expect(parsePlanDue("2026-11-01", now)).toBeUndefined();
    expect(parsePlanDue(1, now)).toBeUndefined();
  });

  it("fails when no LLM planner is available instead of planning deterministically", async () => {
    const command = "fix the login button";
    await expect(
      createPlan({
        command,
        classification: classifyCommand(command),
        agents: [frontend, reviewer],
        policy,
      })
    ).rejects.toThrow(/planner/i);
  });

  it("plans explicit browser verification as QA despite a research classification", async () => {
    const command = "Check the running page at mobile and desktop widths";
    const result = await createPlan({
      command,
      classification: {
        ...classifyCommand(command),
        kind: "research",
        suggestedCapabilities: ["research"],
      },
      agents: [reviewer, qa],
      policy: { ...policy, qaMode: "auto" },
      routingHint: { source: "mention", role: "qa", hard: true },
    });
    expect(result.plan.subtasks.map((subtask) => subtask.kind)).toEqual(["qa"]);
    expect(result.plan.subtasks[0].capability).toBe("browser-testing");
  });

  it("uses the semantic browser-testing capability when text classification says research", async () => {
    const command = "Verify the LandingPage in a browser";
    const result = await createPlan({
      command,
      classification: {
        ...classifyCommand(command),
        kind: "research",
        suggestedCapabilities: ["browser-testing"],
      },
      agents: [reviewer, qa],
      policy: { ...policy, qaMode: "auto" },
    });
    expect(result.plan.subtasks.map((subtask) => subtask.kind)).toEqual(["qa"]);
  });

  it("does not silently replace unavailable or disabled explicit browser QA with research", async () => {
    const command = "Check the running page";
    const input = {
      command,
      classification: {
        ...classifyCommand(command),
        kind: "research" as const,
        suggestedCapabilities: ["research"],
      },
      agents: [reviewer, qa],
      routingHint: { source: "mention" as const, role: "qa", hard: true },
    };
    await expect(createPlan({ ...input, agents: [reviewer], policy: { ...policy, qaMode: "auto" } }))
      .rejects.toThrow(/no browser-testing agent/i);
    await expect(createPlan({ ...input, policy: { ...policy, qaMode: "never" } }))
      .rejects.toThrow(/QA is disabled/i);
  });

  it("keeps a 'testing' hint for a run-command request as a shell task, not browser QA", async () => {
    const command = "tolong jalankan tes";
    const classification = classifyCommand(command);
    expect(classification.kind).toBe("command");
    expect(classification.commands).toEqual(["npm run test"]);
    // Chat uses subtype "testing" for run-test offers; verification uses
    // domain "verification". A run request must never become browser QA.
    const llmResolver = {
      handlesFor: () => [{
        connectionId: "",
        connectionName: "fake",
        config: { provider: "openai-compatible", model: "m", apiKey: "x", baseUrl: "http://x" } as never,
        provider: {
          complete: async () => ({
            content: JSON.stringify({
              goal: "g",
              strategy: "single",
              requiresApproval: false,
              maxConcurrency: 1,
              subtasks: [],
            }),
          }),
        },
      }],
    } as unknown as TaskLlmResolver;
    for (const routingHint of [
      { source: "offer" as const, kind: "testing" },
      { source: "mention" as const, role: "qa", hard: true, kind: "testing" },
    ]) {
      const result = await createPlan({
        command,
        classification,
        agents: [reviewer, shell],
        policy: { ...policy, qaMode: "never" },
        routingHint,
        llmResolver,
      });
      expect(result.plan.subtasks.map((subtask) => subtask.kind)).toEqual(["shell"]);
      expect(result.plan.subtasks[0].description).toBe("Run exactly: npm run test");
    }
  });

  it("adds a QA subtask only when a QA signal fires and a capable agent exists", () => {
    const autoPolicy = { ...policy, qaMode: "auto" as const };
    // Tightened auto: a backend-only change with only a configured QA URL
    // (no UI work, no browser-QA request) gets no QA node.
    const backendCommand = "update the billing api endpoint";
    const withoutQa = heuristicPlan({
      command: backendCommand,
      classification: classifyCommand(backendCommand),
      agents: [backend, reviewer, qa],
      policy: autoPolicy,
      hasQaUrl: true,
    });
    expect(withoutQa.subtasks.some((subtask) => subtask.kind === "qa")).toBe(false);

    // A UI change warrants browser QA.
    const command = "update the dashboard page";
    const withQa = heuristicPlan({
      command,
      classification: { ...classifyCommand(command), suggestedCapabilities: ["frontend-development"] },
      agents: [frontend, reviewer, qa],
      policy: autoPolicy,
    });
    expect(withQa.subtasks.some((subtask) => subtask.kind === "qa")).toBe(true);

    const noAgent = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer],
      policy: autoPolicy,
      hasQaUrl: true,
    });
    expect(noAgent.subtasks.some((subtask) => subtask.kind === "qa")).toBe(false);
    expect(withoutQa.requiresApproval).toBe(true);
  });

  it("reviewMode/qaMode 'always' restore the legacy mandate", () => {
    const command = "update the dashboard page";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer, qa],
      policy: { ...policy, reviewMode: "always", qaMode: "always" },
    });
    expect(plan.subtasks.some((subtask) => subtask.kind === "review")).toBe(true);
    expect(plan.subtasks.some((subtask) => subtask.kind === "qa")).toBe(true);
  });

  it("reviewMode/qaMode 'never' add neither hint even on a risk signal", () => {
    const command = "add oauth login";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer, qa],
      policy: { ...policy, reviewMode: "never", qaMode: "never" },
      hasQaUrl: true,
    });
    expect(plan.subtasks.some((subtask) => subtask.kind === "review")).toBe(false);
    expect(plan.subtasks.some((subtask) => subtask.kind === "qa")).toBe(false);
  });

  it("risk signal (auth) adds review and qa to an auto plan", () => {
    const command = "add oauth login";
    const plan = heuristicPlan({
      command,
      classification: { ...classifyCommand(command), suggestedCapabilities: ["frontend-development"] },
      agents: [frontend, reviewer, qa],
      policy: { ...policy, qaMode: "auto" as const },
    });
    expect(plan.subtasks.some((subtask) => subtask.kind === "review")).toBe(true);
    expect(plan.subtasks.some((subtask) => subtask.kind === "qa")).toBe(true);
  });

  it("adds review and qa to an LLM plan that omits them for code changes (legacy mandate)", () => {
    const plan: ExecutionPlan = {
      version: 1,
      goal: "create flow.txt",
      strategy: "single",
      requiresApproval: true,
      maxConcurrency: 2,
      subtasks: [
        {
          key: "implement",
          title: "Implement",
          description: "create flow.txt",
          kind: "code_change",
          capability: "frontend-development",
          dependencies: [],
          order: 0,
        },
      ],
    };
    const enforced = ensureRequiredSubtasks(plan, [frontend, reviewer, qa]);
    const review = enforced.subtasks.find((subtask) => subtask.kind === "review");
    const qaTask = enforced.subtasks.find((subtask) => subtask.kind === "qa");
    expect(review?.dependencies).toEqual(["implement"]);
    expect(qaTask?.dependencies).toEqual([review?.key]);
    expect(enforced.strategy).toBe("dag");
  });

  it("does not duplicate review or qa when the plan already has them", () => {
    const plan: ExecutionPlan = {
      version: 1,
      goal: "create flow.txt",
      strategy: "dag",
      requiresApproval: true,
      maxConcurrency: 2,
      subtasks: [
        {
          key: "implement",
          title: "Implement",
          description: "create flow.txt",
          kind: "code_change",
          capability: "frontend-development",
          dependencies: [],
          order: 0,
        },
        {
          key: "review",
          title: "Review",
          description: "review",
          kind: "review",
          capability: "code-review",
          dependencies: ["implement"],
          order: 1,
        },
        {
          key: "qa",
          title: "QA",
          description: "qa",
          kind: "qa",
          capability: "browser-testing",
          dependencies: ["review"],
          order: 2,
        },
      ],
    };
    const enforced = ensureRequiredSubtasks(plan, [frontend, reviewer, qa]);
    expect(enforced.subtasks).toHaveLength(3);
  });

  it("does not add qa when no browser-testing agent exists", () => {
    const plan: ExecutionPlan = {
      version: 1,
      goal: "create flow.txt",
      strategy: "single",
      requiresApproval: true,
      maxConcurrency: 2,
      subtasks: [
        {
          key: "implement",
          title: "Implement",
          description: "create flow.txt",
          kind: "code_change",
          capability: "frontend-development",
          dependencies: [],
          order: 0,
        },
      ],
    };
    const enforced = ensureRequiredSubtasks(plan, [frontend]);
    expect(enforced.subtasks.some((subtask) => subtask.kind === "review")).toBe(true);
    expect(enforced.subtasks.some((subtask) => subtask.kind === "qa")).toBe(false);
  });

  it("single-domain change with no risk signal stays direct with one node", () => {
    // Backend work: the default qaMode=auto adds browser QA only for UI work.
    const command = "fix the api endpoint validation";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [backend, reviewer, qa],
      policy,
    });
    expect(plan.subtasks).toHaveLength(1);
    expect(plan.subtasks[0].kind).toBe("code_change");
    expect(plan.strategy).toBe("direct");
  });

  it("plans parallel frontend and backend work for multi-domain requests", () => {
    const command =
      "add a new settings page in the frontend and a settings API endpoint in the backend";
    // Plan 019: `multi` and its owners are the LLM classifier's decision
    // over the registry; the text layer only reads the request's kind.
    const classification = {
      ...classifyCommand(command),
      kind: "multi" as const,
      strategy: "dag" as const,
      reasons: ["the request spans frontend and backend work"],
      suggestedCapabilities: ["frontend-development", "backend-development"],
    };
    const plan = heuristicPlan({
      command,
      classification,
      agents: [frontend, backend, reviewer],
      policy,
    });
    const implementFront = plan.subtasks.find((subtask) => subtask.key === "implement_frontend");
    const implementBack = plan.subtasks.find((subtask) => subtask.key === "implement_backend");
    expect(implementFront?.dependencies).toEqual([]);
    expect(implementBack?.dependencies).toEqual([]);
    const review = plan.subtasks.find((subtask) => subtask.key === "review");
    expect(review?.dependencies).toEqual(["implement_frontend", "implement_backend"]);
  });

  it("relabels a fallback-routed node to its owner and drops UI QA for backend-only work (e2e MEDIUM)", async () => {
    // Assignees have no Frontend: the classifier's default frontend label is
    // served by Backend via fuzzy routing. The node must carry Backend's
    // capability and must not trigger browser QA.
    const command = "Tambah helper countGraphemes di src/lib pakai Intl.Segmenter plus unit test.";
    const classification = { ...classifyCommand(command), suggestedCapabilities: ["backend-development"] };
    const plan = applyPlanningHints(heuristicPlan({ command, classification, agents: [backend, reviewer, qa], policy: { ...policy, qaMode: "auto" as const } }), [backend, reviewer, qa], {
      command,
      classification,
      policy: { ...policy, qaMode: "auto" as const },
    });
    const code = plan.subtasks.filter((s) => s.kind === "code_change");
    expect(code.length).toBeGreaterThan(0);
    expect(code.every((s) => s.capability === "backend-development")).toBe(true);
    expect(plan.subtasks.some((s) => s.kind === "qa")).toBe(false);
  });

  it("keeps UI QA when a Frontend owner serves the UI node", () => {
    const command = "Ganti teks judul di halaman utama, update page component";
    const classification = { ...classifyCommand(command), suggestedCapabilities: ["frontend-development"] };
    const plan = applyPlanningHints(heuristicPlan({ command, classification, agents: [frontend, reviewer, qa], policy: { ...policy, qaMode: "auto" as const } }), [frontend, reviewer, qa], {
      command,
      classification,
      policy: { ...policy, qaMode: "auto" as const },
    });
    expect(plan.subtasks.some((s) => s.kind === "qa")).toBe(true);
  });

  it("does not require approval for read-only work", () => {
    const command = "audit the authentication module";
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [reviewer],
      policy,
    });
    expect(plan.requiresApproval).toBe(false);
  });
});

describe("qaScope", () => {
  const prohibition = [
    "Create structure-check-abc.html with a heading and a paragraph.",
    "Ask @QA to validate only the HTML structure, browser reachability,",
    "console errors and network errors.",
    "Do not take screenshots, do not compare baselines or pixels,",
    "and do not test responsive or desktop/tablet/mobile viewports.",
  ].join(" ");

  it("takes the scope from the plan, not from the request's words", () => {
    // The same words: only the plan's fields ask for screenshots.
    const command = "Run a visual regression check with screenshots of every viewport";
    expect(qaScope({}, command)).toEqual({ visual: false, responsive: true });
    expect(qaScope({ visualQa: true }, command)).toEqual({ visual: true, responsive: true });
  });

  it("lets the request only forbid a part of the plan's scope", () => {
    expect(qaScope({ visualQa: true, responsiveQa: true }, prohibition)).toEqual({
      visual: false,
      responsive: false,
    });
  });

  it("defaults responsive checks on and honors an Indonesian viewport prohibition", () => {
    expect(qaScope({}, "Run QA on the app").responsive).toBe(true);
    expect(qaScope({}, "Jangan uji viewport responsive").responsive).toBe(false);
  });

  it("records structural-only intent on the plan and QA node text", () => {
    const command = [
      "Create structure-check-abc.html.",
      "Ask @QA to validate only HTML structure and browser reachability.",
      "Do not take screenshots or test viewports.",
    ].join(" ");
    const plan = heuristicPlan({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer, qa],
      policy: { ...policy, qaMode: "auto" as const },
      hasQaUrl: true,
    });
    const qaTask = plan.subtasks.find((subtask) => subtask.kind === "qa");
    expect(qaTask).toBeDefined();
    expect(plan.visualQa).toBe(false);
    expect(plan.responsiveQa).toBe(false);
    expect(qaTask?.title).toBe("Validate HTML and browser reachability");
    expect(qaTask?.description.toLowerCase()).not.toContain("screenshot");
  });
});

// Plan 013 step 6: the planner prompt follows reviewMode/qaMode.
describe("planner prompt modes (plan 013 step 6)", () => {
  const promptWith = (overrides: Partial<ReturnType<typeof loadPolicy>>) => {
    const command = "Build the marketing page";
    return buildPlanningPrompt({
      command,
      classification: classifyCommand(command),
      agents: [frontend, reviewer, qa],
      policy: { ...policy, ...overrides },
    });
  };

  it("always mandates review and QA", () => {
    const prompt = promptWith({ reviewMode: "always", qaMode: "always" });
    expect(prompt).toContain("for every code change");
    expect(prompt).toContain("policy reviewMode=always");
    expect(prompt).toContain("policy qaMode=always");
  });

  it("never forbids review and QA", () => {
    const prompt = promptWith({ reviewMode: "never", qaMode: "never" });
    expect(prompt).toContain("policy reviewMode=never");
    expect(prompt).toContain("policy qaMode=never");
    expect(prompt).not.toContain("for every code change");
  });

  it("auto describes the risk/verification signals instead of mandating", () => {
    const prompt = promptWith({});
    expect(prompt).toContain("policy reviewMode=auto");
    expect(prompt).toContain("policy qaMode=auto");
    expect(prompt).toContain("check desktop (1440px), tablet (768px), and mobile (375px) widths by default");
    expect(prompt).toContain("Screenshot and baseline comparison remain opt-in.");
    expect(prompt).not.toContain("for every code change");
  });
});

describe("planner project-name grounding", () => {
  it("tells the planner that the workspace root is the project, not a folder to create", () => {
    const command = "create vite react apps for DemoApp";
    const prompt = buildPlanningPrompt({
      command,
      classification: classifyCommand(command),
      agents: [frontend],
      policy,
    });
    expect(prompt).toContain("The workspace root IS the project");
    expect(prompt).toContain("a LABEL, not a directory");
    expect(prompt).toContain("workspace-relative");
    expect(prompt).toContain("Only name a subdirectory when the user explicitly asks for one");
  });
});

describe("planner workspace layout grounding (e2e ULTRA)", () => {
  it("lists real workspace paths and puts them in the planning prompt", async () => {
    const root = await fsp.mkdtemp(nodePath.join(os.tmpdir(), "layout-"));
    await fsp.mkdir(nodePath.join(root, "src/components"), { recursive: true });
    await fsp.mkdir(nodePath.join(root, "node_modules/x"), { recursive: true });
    await fsp.writeFile(nodePath.join(root, "styles.css"), "");
    await fsp.writeFile(nodePath.join(root, "src/components/header.js"), "");
    const layout = await listWorkspaceLayout(root);
    expect(layout).toEqual(["src/", "src/components/", "styles.css"]);
    const command = "Tambah dark mode toggle";
    const prompt = buildPlanningPrompt({
      command,
      classification: classifyCommand(command),
      agents: [frontend],
      policy,
      workspaceLayout: layout,
    });
    expect(prompt).toContain("Workspace layout (real paths");
    expect(prompt).toContain("styles.css");
    await fsp.rm(root, { recursive: true, force: true });
  });
});
