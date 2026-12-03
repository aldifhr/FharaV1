import { describe, expect, test } from "vitest";
import { storedAgentReply } from "./strip";

const LEAKED = '{"tool":"read_file","arguments":{"path":"src/App.jsx"}}';

describe("storedAgentReply", () => {
  test("a tool call beside an answer is dropped and the answer kept", () => {
    expect(storedAgentReply(`I created a task and handed it to Frontend.\n${LEAKED}`)).toBe(
      "I created a task and handed it to Frontend."
    );
  });

  test("a reply that is only a tool call is dropped", () => {
    expect(storedAgentReply(LEAKED)).toBe("");
    expect(storedAgentReply(`\n${LEAKED}\n`)).toBe("");
  });

  test("tagged markup is stripped and the answer kept", () => {
    expect(storedAgentReply(`I created a task.\n<longcat_tool_call>${LEAKED}</longcat_tool_call>`)).toBe(
      "I created a task."
    );
  });

  test("an answer with no call, and a JSON example that is not one, are stored as written", () => {
    const answer = "The landing page uses one section per screen.";
    expect(storedAgentReply(answer)).toBe(answer);
    const example = 'Contoh:\n```json\n{"name":"fhara","version":"1.0.0"}\n```\nselesai';
    expect(storedAgentReply(example)).toBe(example);
  });
});
