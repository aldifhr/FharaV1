import { describe, expect, test } from "vitest";
import { boardEvidence, boardProgress, taskBoardColumn } from "./taskBoard";

/** Central task management: the rule that turns a task's recorded state into a column. */

describe("taskBoardColumn", () => {
  test("a finished task never reads as work in flight", () => {
    expect(taskBoardColumn({ status: "done", phase: "verification" })).toBe("completed");
    expect(taskBoardColumn({ status: "failed" })).toBe("failed");
    expect(taskBoardColumn({ status: "rejected" })).toBe("failed");
    expect(taskBoardColumn({ status: "cancelled" })).toBe("cancelled");
    expect(taskBoardColumn({ status: "blocked", needsReview: true })).toBe("blocked");
  });

  test("what wants the user is In review, not Running", () => {
    expect(taskBoardColumn({ status: "needs_approval" })).toBe("in_review");
    expect(taskBoardColumn({ status: "waiting_input" })).toBe("in_review");
    // A review or QA pass parked on the user keeps the task out of Running.
    expect(taskBoardColumn({ status: "running", needsReview: true })).toBe("in_review");
    expect(taskBoardColumn({ status: "running", phase: "review" })).toBe("in_review");
    expect(taskBoardColumn({ status: "running", phase: "verification" })).toBe("in_review");
    expect(taskBoardColumn({ status: "running", phase: "implementation" })).toBe("running");
    expect(taskBoardColumn({ status: "running" })).toBe("running");
  });

  test("a pause waits on the user; a provider hold is a blocker", () => {
    expect(taskBoardColumn({ status: "paused", pausedBy: "user" })).toBe("pending");
    expect(taskBoardColumn({ status: "paused", pausedBy: "held" })).toBe("blocked");
    expect(taskBoardColumn({ status: "paused" })).toBe("pending");
  });

  test("a queued task is Ready unless the project's queue holds it", () => {
    expect(taskBoardColumn({ status: "queued" })).toBe("ready");
    expect(taskBoardColumn({ status: "queued", queueHeld: true })).toBe("pending");
    // An unknown word is pending: never guessed into Running.
    expect(taskBoardColumn({ status: "something-new" })).toBe("pending");
  });
});

describe("boardProgress", () => {
  test("counts what finished, failed and is running", () => {
    expect(
      boardProgress([{ status: "completed" }, { status: "skipped" }, { status: "failed" }, { status: "running" }, { status: "pending" }])
    ).toEqual({ done: 2, total: 5, failed: 1, running: 1 });
    expect(boardProgress([])).toEqual({ done: 0, total: 0, failed: 0, running: 0 });
  });
});

describe("boardEvidence", () => {
  test("distinct changed files, a few names, and QA passed only on a finished pass", () => {
    expect(
      boardEvidence({
        changedPaths: ["src/a.ts", "src/a.ts", " src/b.ts ", "", "src/c.ts"],
        qa: [
          { status: "completed" },
          { status: "completed", acceptanceStatus: "rejected" },
          { status: "running" },
          { status: "failed" },
        ],
        shown: 2,
      })
    ).toEqual({ changedFiles: 3, files: ["src/a.ts", "src/b.ts"], qaTotal: 4, qaPassed: 1 });
  });

  test("no files and no QA is an empty evidence, not a passed gate", () => {
    expect(boardEvidence({ changedPaths: [], qa: [] })).toEqual({
      changedFiles: 0,
      files: [],
      qaTotal: 0,
      qaPassed: 0,
    });
  });
});
