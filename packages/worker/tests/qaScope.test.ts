import { describe, expect, it } from "vitest";
import { qaScope } from "@/execution/qaScope";

/**
 * QA scope is the plan's fields. The planner reads the request by meaning in
 * whatever language it is written — "jangan ambil screenshot", "ไม่ต้องถ่าย
 * screenshot" and "不要截图" are the same instruction — so the executor, the
 * QA loop and the approval card read the plan instead of re-reading the
 * request. A word list in English and Indonesian only ever covered two.
 */
describe("qa scope: the plan decides", () => {
  it("the plan's fields carry the scope", () => {
    expect(qaScope({ visualQa: true, responsiveQa: true })).toEqual({ visual: true, responsive: true });
    // Screenshots are opt-in: a plan that never asked for them gets none.
    expect(qaScope({})).toEqual({ visual: false, responsive: true });
  });

  it("viewport checks stay on unless the plan turned them off", () => {
    expect(qaScope({}).responsive).toBe(true);
    expect(qaScope({ responsiveQa: false }).responsive).toBe(false);
  });

  it("a visual run implies viewport checks", () => {
    expect(qaScope({ visualQa: true }).responsive).toBe(true);
    expect(qaScope({ visualQa: true, responsiveQa: false }).responsive).toBe(true);
  });
});
