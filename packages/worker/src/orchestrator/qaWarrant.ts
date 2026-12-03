import { CAPABILITY, type ExecutionPlan } from "@/types";
import { normalizeCapability } from "./capabilities";

const UI_CAPABILITIES = new Set<string>([CAPABILITY.FRONTEND, CAPABILITY.DESIGN]);
const UI_PATH = /(\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less)\b|(^|\/)(app|pages|components|styles|public)(\/|$))/i;

/**
 * True when browser QA is warranted under qaMode=auto: a code change that
 * touches UI — a frontend/design capability, or a UI-ish allowedPath — or a
 * plan that asked for QA itself. The request's own words are never read here:
 * the planner reads "test it in the browser" in whatever language it is
 * written and plans the QA node, which a word list in two languages could
 * never do. Runtime gates (changes applied, project browser-runnable) are
 * enforced by the QA stage itself.
 */
export function qaWarranted(plan: ExecutionPlan): boolean {
  const codeChanges = plan.subtasks.filter((s) => s.kind === "code_change");
  if (codeChanges.length === 0) return false;
  if (plan.subtasks.some((s) => s.kind === "qa")) return true;
  return codeChanges.some(
    (s) =>
      UI_CAPABILITIES.has(normalizeCapability(s.capability)) ||
      (s.allowedPaths ?? []).some((p) => UI_PATH.test(p))
  );
}
