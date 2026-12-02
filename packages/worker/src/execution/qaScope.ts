import { prohibitsResponsiveQa, prohibitsVisualQa } from "@/utils/qaIntent";

/** What QA must actually check on this run. */
export interface PlanQaScope {
  /** Screenshot / baseline comparison (opt-in). */
  visual: boolean;
  /** Viewport checks (on unless the request forbids them). */
  responsive: boolean;
}

/**
 * The QA scope of a plan.
 *
 * The plan decides: `visualQa` asks for screenshot / baseline comparison,
 * `responsiveQa` for viewport checks (default true, today's behaviour). That is
 * the planner's reading of the request, so no word list in the executor, the QA
 * loop or the approval card re-decides it.
 *
 * The request itself can only NARROW the scope: "jangan ambil screenshot" or
 * "tanpa viewport" is a prohibition the user stated, which is a guard (it costs
 * a screenshot run and a false visual diff to ignore it), never an intent guess.
 */
export function qaScope(plan: { visualQa?: boolean; responsiveQa?: boolean }, command: string): PlanQaScope {
  const visual = plan.visualQa === true && !prohibitsVisualQa(command);
  const responsive = ((plan.responsiveQa ?? true) && !prohibitsResponsiveQa(command)) || visual;
  return { visual, responsive };
}
