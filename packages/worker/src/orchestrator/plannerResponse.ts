import type { ExecutionPlan } from "@/types";
import {
  extractRequirementsFallback,
  linkSubtasksToRequirements,
  normalizeLlmRequirements,
  type Requirement,
} from "@/api/functions/lib/requirements";

function isDigits(value: string): boolean {
  return value.length > 0 && [...value].every((ch) => ch >= "0" && ch <= "9");
}

/**
 * Plan 063: normalize the planner's top-level `due` output to a due date
 * (ms epoch). Only an ISO date string (YYYY-MM-DD, optionally with a time)
 * or a ms number is accepted; anything unparsable or already in the past
 * (beyond a day of slack) is dropped — a wrong date is worse than none.
 */
export function parsePlanDue(value: unknown, now = Date.now()): number | undefined {
  const slackMs = 24 * 60 * 60 * 1000;
  if (typeof value === "number") return Number.isFinite(value) && value > now - slackMs ? value : undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length < 10) return undefined;
  const datePart = trimmed.slice(0, 10);
  if (datePart[4] !== "-" || datePart[7] !== "-") return undefined;
  const year = datePart.slice(0, 4);
  const month = datePart.slice(5, 7);
  const day = datePart.slice(8, 10);
  if (!isDigits(year) || !isDigits(month) || !isDigits(day)) return undefined;
  let timePart: string | undefined;
  if (trimmed.length >= 16 && (trimmed[10] === "T" || trimmed[10] === " ") && trimmed[13] === ":") {
    const hh = trimmed.slice(11, 13);
    const mm = trimmed.slice(14, 16);
    if (isDigits(hh) && isDigits(mm)) timePart = `${hh}:${mm}`;
  }
  // A bare date parses as UTC midnight; noon local keeps the calendar day
  // stable in every timezone the app runs in.
  const ms = Date.parse(timePart ? `${datePart}T${timePart}:00` : `${datePart}T12:00:00`);
  return Number.isFinite(ms) && ms > now - slackMs ? ms : undefined;
}

export function withRequirements(
  plan: ExecutionPlan,
  input: { command: string; request?: string; requirements?: Requirement[] },
  parsed: unknown
): ExecutionPlan {
  const request = input.request ?? input.command;
  let requirements: Requirement[];
  let idMap: Map<string, string> | undefined;
  if (input.requirements && input.requirements.length > 0) {
    requirements = input.requirements;
  } else {
    const raw =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).requirements
        : undefined;
    const normalized = normalizeLlmRequirements(raw, request);
    requirements = normalized?.requirements ?? extractRequirementsFallback(request);
    idMap = normalized?.idMap;
  }
  if (requirements.length === 0) return plan;
  return {
    ...plan,
    requirements,
    subtasks: linkSubtasksToRequirements(plan.subtasks, requirements, idMap),
  };
}
