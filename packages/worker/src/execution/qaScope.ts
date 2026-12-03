/** What QA must actually check on this run. */
export interface PlanQaScope {
  /** Screenshot / baseline comparison (opt-in). */
  visual: boolean;
  /** Viewport checks (on unless the plan turned them off). */
  responsive: boolean;
}

/**
 * The QA scope of a plan.
 *
 * The plan decides: `visualQa` asks for screenshot / baseline comparison,
 * `responsiveQa` for viewport checks (default true, today's behaviour). The
 * planner reads the request by meaning in whatever language it is written —
 * "jangan ambil screenshot", "ไม่ต้องถ่าย screenshot" and "不要截图" are the
 * same instruction, and a word list in two languages only ever covered two of
 * them. The executor, the QA loop and the approval card read these fields
 * instead of re-reading the request.
 */
export function qaScope(plan: { visualQa?: boolean; responsiveQa?: boolean }): PlanQaScope {
  const visual = plan.visualQa === true;
  const responsive = plan.responsiveQa ?? true;
  return { visual, responsive: responsive || visual };
}
