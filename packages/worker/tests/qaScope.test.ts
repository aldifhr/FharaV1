import { describe, expect, it } from "vitest";
import { qaScope } from "@/execution/qaScope";
import { prohibitsResponsiveQa, prohibitsVisualQa } from "@/utils/qaIntent";

/**
 * QA scope used to be decided by word lists in the executor, the QA loop and
 * the approval card. It is the plan's fields now (the planner reads the
 * request); the request itself can only forbid a part of it.
 */
describe("qa scope: the plan decides, the request only forbids", () => {
  it("the plan's fields carry the scope", () => {
    expect(qaScope({ visualQa: true, responsiveQa: true }, "redesign the landing page")).toEqual({
      visual: true,
      responsive: true,
    });
    // Screenshots are opt-in: a plan that never asked for them gets none,
    // even when the request mentions a screenshot.
    expect(qaScope({}, "build a screenshot page")).toEqual({ visual: false, responsive: true });
  });

  it("viewport checks stay on unless the plan or the request says no", () => {
    expect(qaScope({}, "fix the login form").responsive).toBe(true);
    expect(qaScope({ responsiveQa: false }, "fix the login form").responsive).toBe(false);
    expect(qaScope({}, "fix the login form, do not test viewports").responsive).toBe(false);
  });

  it("a visual run implies viewport checks", () => {
    expect(qaScope({ visualQa: true }, "compare against the previous baseline").responsive).toBe(true);
  });

  it("the request can forbid screenshots the plan asked for", () => {
    const command = "check the desktop, tablet and mobile layouts, no screenshots";
    expect(prohibitsVisualQa(command)).toBe(true);
    expect(qaScope({ visualQa: true, responsiveQa: true }, command)).toEqual({ visual: false, responsive: true });
  });

  it("a prohibition only reaches its own clause", () => {
    const command = "do not take screenshots";
    expect(prohibitsVisualQa(command)).toBe(true);
    expect(prohibitsResponsiveQa(command)).toBe(false);
    expect(qaScope({ responsiveQa: true }, command).responsive).toBe(true);
  });

  it("a bare mention is not a prohibition", () => {
    expect(prohibitsVisualQa("add a screenshot gallery to the settings page")).toBe(false);
    expect(prohibitsResponsiveQa("make the grid responsive")).toBe(false);
  });
});
