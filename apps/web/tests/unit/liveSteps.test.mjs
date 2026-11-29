import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activityOf,
  currentSubtask,
  elapsedLabel,
  latestReasoning,
  liveStepOf,
  liveStepsOf,
} from "../../lib/liveSteps.ts";

const ev = (id, type, payload, at = 0) => ({ id, type, at, payload });

test("a provider tool call becomes one row, titled and failing when the provider said so", () => {
  assert.deepEqual(
    liveStepOf(ev("e1", "native.tool", { tool: "read", title: "Reading src/app.tsx", status: "completed" }, 5)),
    { id: "e1", at: 5, label: "Reading src/app.tsx", state: "ok" },
  );
  assert.equal(liveStepOf(ev("e2", "native.tool", { tool: "bash", target: "pnpm test", status: "running" })).label, "bash pnpm test");
  assert.equal(liveStepOf(ev("e2", "native.tool", { tool: "bash", target: "pnpm test", status: "running" })).state, "active");
  const failed = liveStepOf(ev("e3", "native.tool", { tool: "bash", target: "npm test", status: "error", error: "exit 1" }));
  assert.equal(failed.state, "failed");
  assert.equal(failed.detail, "exit 1");
});

test("a command, a check and a file change each read as one sentence", () => {
  assert.equal(
    liveStepOf(ev("c1", "shell.command", { command: "npx", args: ["create-vite", "DemoApp"] })).label,
    "Running npx create-vite DemoApp",
  );
  assert.equal(liveStepOf(ev("c2", "command.waiting_approval", { command: "git", args: ["push"] })).label, "Waiting for approval git push");
  assert.deepEqual(liveStepOf(ev("c3", "task.check", { label: "verify:typecheck", status: "failed" })), {
    id: "c3",
    at: 0,
    label: "Checked verify:typecheck",
    state: "failed",
  });
  assert.deepEqual(liveStepOf(ev("c4", "fileChanges.updated", { filePaths: ["src/a.ts", "src/b.ts"] })), {
    id: "c4",
    at: 0,
    label: "Changed 2 files",
    detail: "src/a.ts",
    state: "ok",
  });
});

test("reading files and waiting for a pick are rows too; an empty echo is not", () => {
  assert.deepEqual(liveStepOf(ev("a1", "agent.context", { readPaths: ["a.ts", "b.ts", "c.ts", "d.ts"] })), {
    id: "a1",
    at: 0,
    label: "Reading 4 files",
    detail: "a.ts, b.ts, c.ts",
    state: "active",
  });
  assert.equal(liveStepOf(ev("a2", "agent.context", { retry: true })).label, "Retrying the model answer");
  assert.equal(liveStepOf(ev("a3", "agent.context", {})), null);
  assert.equal(liveStepOf(ev("o1", "options.waiting", { title: "Which UI?" })).label, "Waiting for your pick: Which UI?");
  assert.equal(liveStepOf(ev("d1", "orchestrator.decision", { reasoning: "split the node" })), null);
  assert.equal(liveStepOf(ev("x1", "task.stage", { stage: "running" })), null);
});

test("the step list keeps the newest rows, oldest first", () => {
  const events = [
    ev("s1", "task.check", { label: "lint", status: "passed" }),
    ev("s2", "task.stage", {}),
    ev("s3", "task.check", { label: "test", status: "failed" }),
    ev("s4", "task.check", { label: "build", status: "running" }),
  ];
  assert.deepEqual(liveStepsOf(events, 6).map((step) => step.id), ["s1", "s3", "s4"]);
  assert.deepEqual(liveStepsOf(events, 2).map((step) => step.id), ["s3", "s4"]);
});

test("the newest decision reasoning is the one shown", () => {
  const events = [
    ev("d1", "orchestrator.decision", { reasoning: "first pass", action: "continue" }),
    ev("m1", "native.tool", { tool: "read" }),
    ev("d2", "orchestrator.decision", { reasoning: "second pass", action: "delegate" }),
  ];
  assert.deepEqual(latestReasoning(events), { id: "d2", at: 0, text: "second pass" });
  assert.equal(latestReasoning([ev("d1", "orchestrator.decision", {})]), null);
  assert.equal(latestReasoning([]), null);
});

test("the running subtask is the one that reported activity last", () => {
  const active = [
    { key: "a", status: "running", activity: "Reading 2 files", activityAt: 100, startedAt: 50 },
    { key: "b", status: "running", activityAt: 200, startedAt: 10 },
    { key: "c", status: "waiting_approval", startedAt: 300 },
  ];
  assert.equal(currentSubtask(active).key, "c");
  assert.equal(currentSubtask([]), null);
  assert.equal(activityOf(active[0]), "Reading 2 files");
  assert.equal(activityOf(active[1]), "Starting");
  assert.equal(activityOf(active[2]), "Waiting for approval");
  assert.equal(activityOf(null), "");
});

test("the elapsed line reads in seconds, minutes and hours", () => {
  assert.equal(elapsedLabel(1_000), "just now");
  assert.equal(elapsedLabel(12_000), "12s");
  assert.equal(elapsedLabel(125_000), "2m 05s");
  assert.equal(elapsedLabel(120_000), "2m");
  assert.equal(elapsedLabel(3_840_000), "1h 04m");
  assert.equal(elapsedLabel(-1), "");
});
