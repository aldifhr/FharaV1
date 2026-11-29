import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOrchestestJson,
  evaluateOrchestest,
  orchestestFilename,
} from "../../lib/orchestest.ts";

const baseTask = {
  _id: "task-1",
  title: "Test prompt",
  projectId: "project-1",
  projectName: "Demo",
  status: "done",
  phase: null,
  branchName: null,
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_060_000,
  errorMessage: null,
  command: "Read the README and summarise it",
};

const makeRun = (overrides = {}) => ({
  task: { ...baseTask },
  totals: {
    durationMs: 60_000,
    calls: 3,
    inputTokens: 100,
    outputTokens: 50,
    estimatedCost: 0.01,
    byModel: {},
    byAgent: [],
    unattributed: null,
  },
  steps: [
    { id: "received", type: "received", title: "Instruction received", status: "completed" },
    {
      id: "plan",
      type: "plan",
      title: "Plan",
      status: "completed",
      plans: [{ version: 1, strategy: "Read then summarise", createdBy: "cto", subtaskCount: 1 }],
    },
    { id: "exec", type: "execution", title: "Read the README", status: "completed", role: "backend" },
  ],
  routing: {
    classification: {
      kind: "research",
      complexity: "simple",
      concerns: [],
      reasons: [],
      strategy: "direct",
    },
    planner: { mode: "cto", strategy: "Read then summarise" },
    subtasks: [
      { key: "s1", title: "Read the README", capability: "backend", role: "Backend", match: "exact" },
    ],
  },
  events: [],
  handoffs: [],
  edges: [],
  eventsTruncated: false,
  ...overrides,
});

test("a finished run with all stages recorded passes every check", () => {
  const verdict = evaluateOrchestest(makeRun());
  assert.equal(verdict.status, "pass");
  assert.equal(verdict.checks.length, 5);
  assert.ok(verdict.checks.every((check) => check.status === "pass"));
  assert.equal(verdict.summary, "All 5 checks passed");
  assert.equal(verdict.errorCount, 0);
  assert.equal(verdict.finalError, null);
});

test("an unmet check on a live run is pending, not failed", () => {
  const run = makeRun({
    task: { ...baseTask, status: "queued", endedAt: null },
    steps: [{ id: "received", type: "received", title: "Instruction received", status: "completed" }],
    routing: { classification: null, planner: { mode: "unknown" }, subtasks: [] },
  });
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.status, "running");
  assert.ok(verdict.checks.every((check) => check.status === "pending"));
  assert.ok(!verdict.summary.includes("failed"));
});

test("a terminal failure is reported with its error", () => {
  const run = makeRun({
    task: { ...baseTask, status: "failed", errorMessage: "Provider unavailable" },
    steps: [
      { id: "received", type: "received", title: "Instruction received", status: "completed" },
      { id: "plan", type: "plan", title: "Plan", status: "completed", plans: [] },
      { id: "exec", type: "execution", title: "Read the README", status: "failed", error: "timeout" },
    ],
  });
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.status, "fail");
  assert.equal(verdict.errorCount, 1);
  assert.equal(verdict.finalError, "Provider unavailable");
  const completion = verdict.checks.find((check) => check.id === "completion");
  assert.equal(completion.status, "fail");
  assert.ok(completion.detail.includes("Provider unavailable"));
});

test("a degraded plan is a warning, not a pass", () => {
  const base = makeRun();
  const run = {
    ...base,
    plan: {
      version: 1,
      createdBy: "fallback",
      degradedReason: "plan.subtasks must be a non-empty array",
      estimate: null,
    },
    routing: {
      ...base.routing,
      planner: {
        mode: "heuristic",
        reason: "plan.subtasks must be a non-empty array",
      },
    },
  };
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.status, "warn");
  const plan = verdict.checks.find((check) => check.id === "plan");
  assert.equal(plan.status, "warn");
  assert.ok(plan.detail.includes("plan.subtasks must be a non-empty array"));
  assert.equal(verdict.warnings.length, 1);
  assert.ok(verdict.summary.includes("warning"));
});

test("a done run with a completion warning is a warning, not a pass", () => {
  const run = makeRun();
  run.task.completionWarning = "QA skipped: Chromium is not installed";
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.status, "warn");
  assert.ok(verdict.checks.find((c) => c.id === "completion").detail.includes("QA skipped"));
});

test("completed with gaps fails even when the task status is done", () => {
  const run = makeRun();
  run.task.requirementCoverage = { outcome: "completed_with_gaps" };
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.status, "fail");
  const completion = verdict.checks.find((c) => c.id === "completion");
  assert.equal(completion.status, "fail");
  assert.ok(completion.detail.includes("Completed with gaps"));
});

test("a fallback plan version is a warning even when a later version is clean", () => {
  const run = makeRun();
  run.steps[1].plans = [
    { version: 1, createdBy: "fallback", strategy: "direct", goal: "x", createdAt: 1, subtaskCount: 1 },
    { version: 2, createdBy: "orchestrator", strategy: "dag", goal: "x", createdAt: 2, subtaskCount: 2 },
  ];
  const verdict = evaluateOrchestest(run);
  assert.equal(verdict.checks.find((c) => c.id === "plan").status, "warn");
});

test("JSON export keeps the prompt, verdict and full trace", () => {
  const run = makeRun();
  const meta = {
    prompt: "Read the README and summarise it",
    projectId: "project-1",
    projectName: "Demo",
    permissionMode: "supervised",
    taskId: "task-1",
    requestedAt: 1_700_000_000_000,
  };
  const doc = JSON.parse(
    buildOrchestestJson(run, meta, { exportedAt: Date.UTC(2026, 0, 2, 3, 4, 5), appVersion: "1.0.0" })
  );
  assert.equal(doc.kind, "orchestest");
  assert.equal(doc.exportedAt, "2026-01-02T03:04:05.000Z");
  assert.equal(doc.appVersion, "1.0.0");
  assert.equal(doc.test.prompt, meta.prompt);
  assert.equal(doc.test.permissionMode, "supervised");
  assert.equal(doc.test.requestedAt, "2023-11-14T22:13:20.000Z");
  assert.equal(doc.test.verdict.status, "pass");
  assert.equal(doc.run.task._id, "task-1");
  assert.equal(doc.run.steps.length, 3);
});

test("filename is a short ascii slug with a local export timestamp", () => {
  const exportedAt = new Date(2026, 0, 2, 3, 4).getTime();
  const name = orchestestFilename({ prompt: "Fix the Login Redirect bug!" }, exportedAt);
  assert.equal(name, "orchestest-fix-the-login-redirect-bug-20260102-0304.json");
  assert.equal(orchestestFilename({ prompt: "***" }, 0).startsWith("orchestest-run-"), true);
});
