import { describe, expect, it } from "vitest";
import { shouldAutoCreateTask, threadHoldsWork, type AutoTaskInput } from "./autoTask";

const base: AutoTaskInput = {
  workShaped: false,
  runRequest: false,
  optionPick: false,
  pasted: false,
  mentionCount: 0,
  autoCreateChatTasks: undefined,
};

describe("autoTask: work-shaped messages create a task, addressed or not", () => {
  it("creates for a change request and a run request", () => {
    expect(shouldAutoCreateTask({ ...base, workShaped: true })).toBe(true);
    expect(shouldAutoCreateTask({ ...base, runRequest: true })).toBe(true);
  });

  it("does not create for chat-only messages", () => {
    expect(shouldAutoCreateTask(base)).toBe(false);
  });

  it("keeps a work-shaped task when the To picker addressed an agent", () => {
    expect(shouldAutoCreateTask({ ...base, workShaped: true, mentionCount: 1 })).toBe(true);
  });

  it("never overrides an @mention on a chat-only message or pasted text", () => {
    expect(shouldAutoCreateTask({ ...base, mentionCount: 1 })).toBe(false);
    expect(shouldAutoCreateTask({ ...base, workShaped: true, pasted: true })).toBe(false);
  });

  it("starts the task for an option pick the classifier read as work", () => {
    // The pick decides how to build what the user asked for: no second button.
    expect(shouldAutoCreateTask({ ...base, optionPick: true, pickIsWork: true })).toBe(true);
    // A preference recorded in a discussion, or a pick nothing could read.
    expect(shouldAutoCreateTask({ ...base, optionPick: true, pickIsWork: false })).toBe(false);
    expect(shouldAutoCreateTask({ ...base, optionPick: true })).toBe(false);
    // The project opt-out holds for a pick too.
    expect(shouldAutoCreateTask({ ...base, optionPick: true, pickIsWork: true, autoCreateChatTasks: false })).toBe(false);
  });

  it("respects the project opt-out", () => {
    expect(shouldAutoCreateTask({ ...base, workShaped: true, autoCreateChatTasks: false })).toBe(false);
    expect(shouldAutoCreateTask({ ...base, workShaped: true, autoCreateChatTasks: true })).toBe(true);
  });
});


describe("threadHoldsWork: a thread only absorbs the request while its task is live", () => {
  it("holds the work while a task is queued, running, paused or parked on the user", () => {
    for (const status of ["queued", "running", "paused", "needs_approval", "waiting_input"]) {
      expect(threadHoldsWork(status)).toBe(true);
    }
  });

  it("holds nothing once the task finished, so a new request starts a new task", () => {
    for (const status of ["done", "failed", "rejected", "blocked", "cancelled"]) {
      expect(threadHoldsWork(status)).toBe(false);
    }
  });

  it("holds nothing without a task (a conversation thread, or no thread)", () => {
    expect(threadHoldsWork(null)).toBe(false);
    expect(threadHoldsWork(undefined)).toBe(false);
  });
});
