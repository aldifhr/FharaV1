import { describe, expect, it } from "vitest";
import { writerForMentioned } from "./mentionedWriter";
import type { ChatAgent } from "./team";

const qa: ChatAgent = { _id: "qa", name: "Quinn", role: "qa" };
const frontend: ChatAgent = { _id: "fe", name: "Eir", role: "frontend" };
const backend: ChatAgent = { _id: "be", name: "Johanne", role: "backend" };

describe("writerForMentioned", () => {
  it("keeps a writing mention for work", () => {
    expect(writerForMentioned([frontend], [backend, frontend, qa], true)).toEqual({
      mentioned: [frontend],
      redirected: null,
    });
  });

  it("redirects a read-only mention to the routed writer", () => {
    expect(writerForMentioned([qa], [backend, frontend, qa], true)).toEqual({
      mentioned: [backend],
      redirected: backend,
    });
  });

  it("keeps read-only mentions for a non-writing request", () => {
    expect(writerForMentioned([qa], [backend, frontend, qa], false)).toEqual({
      mentioned: [qa],
      redirected: null,
    });
  });

  it("does not redirect when nothing was mentioned", () => {
    expect(writerForMentioned([], [backend, qa], true)).toEqual({ mentioned: [], redirected: null });
  });
});
