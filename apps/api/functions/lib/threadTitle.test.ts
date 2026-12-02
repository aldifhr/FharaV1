import { describe, expect, test } from "vitest";
import { THREAD_TITLE_MAX, firstLineOf, titleFromMessage } from "./threadTitle";

describe("a thread's title from its first request", () => {
  test("the first non-blank line names the thread", () => {
    expect(titleFromMessage("\n\n  Fix the checkout totals  \n\nit bounces twice")).toBe("Fix the checkout totals");
    expect(firstLineOf("   \n\t\n")).toBe("");
    expect(titleFromMessage("   ")).toBeNull();
  });

  test("a markdown marker never starts the name", () => {
    expect(titleFromMessage("## Fix the login redirect")).toBe("Fix the login redirect");
    expect(titleFromMessage("- add dark mode")).toBe("add dark mode");
    expect(titleFromMessage("*   tighten the spacing")).toBe("tighten the spacing");
    expect(titleFromMessage("> quote first")).toBe("quote first");
    // A bare marker leaves nothing to strip into: the line itself stands.
    expect(titleFromMessage("###")).toBe("###");
  });

  test("runs of space and tabs collapse into one space", () => {
    expect(titleFromMessage("fix\t the   login\tform ")).toBe("fix the login form");
  });

  test("a long request is cut on a word, within the limit", () => {
    const title = titleFromMessage("make the checkout page remember the last used address for a returning customer");
    expect(title).toBe("make the checkout page remember the last used address for a");
    expect((title ?? "").length).toBeLessThanOrEqual(THREAD_TITLE_MAX);
  });

  test("a cut with no space to fall back to stops at the limit", () => {
    const title = titleFromMessage("x".repeat(THREAD_TITLE_MAX + 20));
    expect(title).toBe("x".repeat(THREAD_TITLE_MAX));
    expect(titleFromMessage("fix the login form", 5)).toBe("fix t");
  });
});
