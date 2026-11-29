/**
 * Orchestrator test: pure verdict + JSON export for a run started from the
 * /orchestest page. It consumes the same `api.runs.get` payload as runExport
 * and stays free of DOM and runtime dependencies, so it is unit-testable.
 */
import type { RunExportData } from "./runExport";
import { isActiveStatus, isErrorStatus } from "./runFormat";

export type CheckStatus = "pass" | "warn" | "fail" | "pending";
export type OrchestestCheck = { id: string; label: string; status: CheckStatus; detail: string };
export type VerdictStatus = "pass" | "warn" | "fail" | "running";

export type OrchestestVerdict = {
  status: VerdictStatus;
  summary: string;
  checks: OrchestestCheck[];
  warnings: string[];
  errorCount: number;
  finalError: string | null;
};

const words = (value: string): string => value.split("_").join(" ");

function detailParts(parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

/**
 * Turn a run trace into a small health check: did the orchestrator understand
 * the instruction, produce a plan, route subtasks, execute them and finish?
 * An unmet check on a live run is "pending", not "fail".
 */
export function evaluateOrchestest(run: RunExportData): OrchestestVerdict {
  const active = isActiveStatus(run.task.status) || run.task.endedAt === null;
  const checks: OrchestestCheck[] = [];

  const classification = run.routing?.classification ?? null;
  checks.push({
    id: "classification",
    label: "Intent classified",
    status: classification?.kind ? "pass" : active ? "pending" : "fail",
    detail: classification
      ? detailParts([classification.kind, classification.complexity, classification.strategy])
      : "No classification event recorded",
  });

  const planStep = run.steps.find((step) => step.type === "plan");
  const versions = planStep?.plans ?? [];
  const latest = versions.length ? versions[versions.length - 1] : null;
  const degradedReason = run.plan?.degradedReason ?? null;
  const degraded =
    degradedReason !== null ||
    versions.some((version) => version.createdBy === "fallback") ||
    run.routing?.planner?.mode === "heuristic";
  checks.push({
    id: "plan",
    label: "Execution plan produced",
    status: !planStep ? (active ? "pending" : "fail") : degraded ? "warn" : "pass",
    detail: planStep
      ? detailParts([
          `${versions.length || 1} version(s)`,
          latest?.subtaskCount !== null && latest?.subtaskCount !== undefined ? `${latest.subtaskCount} subtask(s)` : null,
          degradedReason ? `degraded: ${degradedReason}` : degraded ? "fallback planner" : null,
        ])
      : "No plan step recorded",
  });

  const subtasks = run.routing?.subtasks ?? [];
  const routed = subtasks.filter((subtask) => Boolean(subtask.role));
  checks.push({
    id: "routing",
    label: "Subtasks routed to agents",
    status: routed.length > 0 ? "pass" : active ? "pending" : "fail",
    detail: subtasks.length
      ? `${routed.length} of ${subtasks.length} subtask(s) assigned to a role`
      : "No subtask routing recorded",
  });

  const executions = run.steps.filter((step) => step.type === "execution");
  const completed = executions.filter((step) => step.status === "completed");
  const failedExecutions = executions.filter((step) => isErrorStatus(step.status) || Boolean(step.error));
  checks.push({
    id: "execution",
    label: "Agents executed subtasks",
    status: completed.length > 0 ? "pass" : active ? "pending" : "fail",
    detail: executions.length
      ? `${completed.length} completed of ${executions.length} execution(s), ${failedExecutions.length} failed`
      : "No execution recorded",
  });

  const status = run.task.status;
  const coverageOutcome = run.task.requirementCoverage?.outcome ?? null;
  const terminalPass = status === "done";
  const terminalFail = isErrorStatus(status);
  const completionStatus: CheckStatus =
    coverageOutcome === "completed_with_gaps"
      ? "fail"
      : terminalPass
        ? run.task.completionWarning
          ? "warn"
          : "pass"
        : terminalFail
          ? "fail"
          : active
            ? "pending"
            : "fail";
  checks.push({
    id: "completion",
    label: "Task reached a result",
    status: completionStatus,
    detail:
      coverageOutcome === "completed_with_gaps"
        ? `Completed with gaps${run.task.completionWarning ? `: ${run.task.completionWarning}` : ""}`
        : terminalPass
          ? run.task.completionWarning
            ? `Completed with a warning: ${run.task.completionWarning}`
            : "Completed"
          : terminalFail
            ? `Task ${words(status)}${run.task.errorMessage ? `: ${run.task.errorMessage}` : ""}`
            : `Task is ${words(status)}`,
  });

  const failed = checks.filter((check) => check.status === "fail").length;
  const pending = checks.filter((check) => check.status === "pending").length;
  const warnings = checks.filter((check) => check.status === "warn");
  const passed = checks.length - failed - pending - warnings.length;
  const verdict: VerdictStatus = failed > 0 ? "fail" : pending > 0 ? "running" : warnings.length > 0 ? "warn" : "pass";
  const summary =
    verdict === "pass"
      ? `All ${checks.length} checks passed`
      : verdict === "warn"
        ? `${warnings.length} warning(s) · ${passed} passed`
        : verdict === "fail"
          ? `${failed} check(s) failed · ${passed} passed`
          : `${pending} check(s) in progress · ${passed} passed`;

  const errorCount = run.steps.filter((step) => isErrorStatus(step.status)).length;
  return {
    status: verdict,
    summary,
    checks,
    warnings: warnings.map((check) => check.detail),
    errorCount,
    finalError: run.task.errorMessage ?? null,
  };
}

export type OrchestestMeta = {
  prompt: string;
  projectId?: string | null;
  projectName?: string | null;
  permissionMode?: string | null;
  taskId?: string | null;
  requestedAt?: number | null;
};

export type OrchestestExportOptions = {
  exportedAt: number;
  appVersion?: string | null;
};

/** Full test record: the request, the verdict and the unmodified run trace. */
export function buildOrchestestJson(
  run: RunExportData,
  meta: OrchestestMeta,
  opts: OrchestestExportOptions
): string {
  return JSON.stringify(
    {
      kind: "orchestest",
      exportedAt: new Date(opts.exportedAt).toISOString(),
      ...(opts.appVersion ? { appVersion: opts.appVersion } : {}),
      test: {
        prompt: meta.prompt,
        ...(meta.projectId ? { projectId: meta.projectId } : {}),
        ...(meta.projectName ? { projectName: meta.projectName } : {}),
        ...(meta.permissionMode ? { permissionMode: meta.permissionMode } : {}),
        ...(meta.taskId ? { taskId: meta.taskId } : {}),
        ...(meta.requestedAt !== undefined && meta.requestedAt !== null
          ? { requestedAt: new Date(meta.requestedAt).toISOString() }
          : {}),
        verdict: evaluateOrchestest(run),
      },
      run,
    },
    null,
    2
  );
}

const pad = (value: number): string => String(value).padStart(2, "0");

function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** ASCII, max 48 chars, no trailing dash, never empty. */
function slugify(text: string): string {
  const parts: string[] = [];
  let current = "";
  for (const ch of text.toLowerCase()) {
    const code = ch.charCodeAt(0);
    const letter = code >= 97 && code <= 122;
    const digit = code >= 48 && code <= 57;
    if (letter || digit) {
      current += ch;
    } else if (current) {
      parts.push(current);
      current = "";
    }
  }
  if (current) parts.push(current);
  let slug = parts.join("-").slice(0, 48);
  while (slug.endsWith("-")) slug = slug.slice(0, -1);
  return slug || "run";
}

/** `orchestest-<slug>-<YYYYMMDD-HHmm>.json`. */
export function orchestestFilename(meta: OrchestestMeta, exportedAt: number): string {
  return `orchestest-${slugify(meta.prompt)}-${stamp(exportedAt)}.json`;
}
