import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRunBundleJson, buildRunBundleMarkdown, buildRunMarkdown } from "../../lib/runExport.ts";

const run = (title) => ({
  task: {
    _id: `task-${title}`,
    title,
    projectName: "Demo",
    projectId: "projects:demo",
    conversationId: null,
    status: "done",
    phase: null,
    permissionMode: "supervised",
    mode: "orchestrated",
    branchName: null,
    errorMessage: null,
    command: null,
    pendingQuestion: null,
    completionWarning: null,
    requirementCoverage: null,
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
  },
  totals: {
    durationMs: 60_000,
    inputTokens: 10,
    outputTokens: 5,
    calls: 1,
    estimatedCost: 0.01,
    estimated: false,
    byModel: {},
    byAgent: [],
    byTier: {
      planner: { inputTokens: 0, outputTokens: 0, calls: 0, estimatedCost: null },
      worker: { inputTokens: 10, outputTokens: 5, calls: 1, estimatedCost: 0.01 },
      reviewer: { inputTokens: 0, outputTokens: 0, calls: 0, estimatedCost: null },
      other: { inputTokens: 0, outputTokens: 0, calls: 0, estimatedCost: null },
    },
    unattributed: null,
    usageTruncated: false,
  },
  steps: [{ type: "plan", title: "Plan", status: "done", role: "cto", plans: [], detail: "Plan detail" }],
  events: [],
  handoffs: [],
  edges: [],
  eventsTruncated: false,
  plan: null,
  replans: [],
  contracts: [],
  graph: [],
  routing: null,
});

const opts = { exportedAt: Date.UTC(2026, 0, 2, 3, 4, 5), appVersion: "1.0.0" };

test("JSON bundle keeps every full trace in order with export metadata", () => {
  const doc = JSON.parse(buildRunBundleJson([run("first"), run("second")], { ...opts, projectId: "p1" }));
  assert.equal(doc.exportedAt, "2026-01-02T03:04:05.000Z");
  assert.equal(doc.appVersion, "1.0.0");
  assert.equal(doc.projectId, "p1");
  assert.equal(doc.count, 2);
  assert.deepEqual(doc.runs.map((r) => r.task.title), ["first", "second"]);
  assert.equal(doc.runs[0].steps[0].detail, "Plan detail");
  const bare = JSON.parse(buildRunBundleJson([run("x")], { exportedAt: opts.exportedAt }));
  assert.equal("projectId" in bare, false);
  assert.equal("appVersion" in bare, false);
});

test("Markdown bundle joins whole run reports, not just row summaries", () => {
  const md = buildRunBundleMarkdown([run("first"), run("second")], opts);
  assert.equal(md.includes("# Run report: first"), true);
  assert.equal(md.includes("# Run report: second"), true);
  assert.equal(md.includes("## Plan"), true);
  assert.equal(md.includes("## Timeline (1 steps)"), true);
  assert.equal(md.split("\n\n---\n\n").length, 2);
});


test("the footer carries the run's ids, mode and counts below the events", () => {
  const md = buildRunMarkdown(run("details"), opts);
  assert.equal(md.includes("## Run details"), true);
  assert.equal(md.includes("| Task | task-details · orchestrated |"), true);
  assert.equal(md.includes("| Project | Demo · projects:demo |"), true);
  assert.equal(md.includes("| Permissions | supervised |"), true);
  assert.equal(md.includes("| Steps | 1 (1 plan) |"), true);
  assert.equal(md.includes("| Checks | 0 |"), true);
  assert.equal(md.includes("| Events | 0 of 0 |"), true);
  assert.equal(md.includes("| Tokens by tier | worker 10/5 |"), true);
  assert.equal(md.includes("| Truncated | no |"), true);
  assert.equal(md.includes("_End of report · 1 steps"), true);
  // It is the footer: below the timeline (and below the events, when there are any).
  assert.equal(md.indexOf("## Run details") > md.indexOf("## Timeline"), true);
  assert.equal(md.trimEnd().endsWith("_"), true);
});

test("the footer reports how many events the document carries", () => {
  const events = Array.from({ length: 3 }, (_, i) => ({
    _id: `e${i}`,
    sequence: i + 1,
    type: "task.claimed",
    level: "info",
    message: null,
    subtaskKey: null,
    payload: null,
    createdAt: 1_700_000_000_000 + i * 1000,
  }));
  const md = buildRunMarkdown({ ...run("events"), events }, opts);
  assert.equal(md.includes("## Events (last 3 of 3)"), true);
  assert.equal(md.includes("| Events | 3 of 3 |"), true);
  assert.equal(md.indexOf("## Run details") > md.indexOf("## Events (last 3 of 3)"), true);
});
