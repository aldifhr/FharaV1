export interface QaCheck {
  label: string;
  /** Human-readable test objective/description. */
  objective: string;
  /** Steps executed during the check. */
  steps: string[];
  /** Expected result for the feature being tested. */
  expected: string;
  /** Actual result observed from the feature. */
  actual: string;
  /** Evidence (screenshots, DOM snapshots, network traces) supporting the result. */
  evidence?: string;
  /** Additional details (free-form, carried from the old interface). */
  details?: string;
  status: "passed" | "failed" | "inconclusive";
  /**
   * Workspace-relative source file the failure points at (derived from a
   * console error's stack / source location), so the fix agent gets a
   * file hint instead of an empty path.
   */
  filePath?: string;
  /**
   * Console errors classified as pre-existing (hydration-mismatch warnings
   * or errors whose stack names no file this task changed). They never fail
   * the check; they are surfaced as a warning.
   */
  preExisting?: string[];
  /** Label for visual regression comparison (optional). */
  visualLabel?: string;
  /** Present only for an assertion explicitly linked by the accepted plan. */
  requirementId?: string;
}

export interface QaReport {
  /**
   * `blocked` = the QA ENVIRONMENT could not run the check (no browser
   * binary, no node_modules, no dev script, npm missing). It is never a
   * code defect and must not be routed to an implementer fix.
   */
  verdict: "passed" | "failed" | "inconclusive" | "blocked";
  checks: QaCheck[];
  failures: string[];
  inconclusive: string[];
  /** Why QA was blocked (environment), when verdict is "blocked". */
  blockedReason?: string;
  /** Structured QA-agent report (evidence first); absent for the deterministic pass. */
  agent?: QaAgentReport;
}

/** Outcome of one executed (or deliberately not executed) QA case. */
export type QaCaseStatus = "passed" | "failed" | "blocked" | "not_tested" | "not_applicable";

/** One piece of captured proof that a tool actually produced. */
export interface QaAgentEvidence {
  id: string;
  kind: "browser" | "http" | "command" | "file" | "log" | "screenshot";
  /** The tool call this evidence came from (`browser_navigate`, `api_send_request`, ...). */
  tool: string;
  label: string;
  detail: string;
  at: number;
  url?: string;
  /** Workspace-relative artifact (screenshot, Playwright report, log tail). */
  artifact?: string;
}

/** One test scenario: a requirement exercised along one dimension. */
export interface QaAgentScenario {
  id: string;
  requirementId?: string;
  title: string;
  dimension: string;
  given: string;
  when: string;
  then: string;
}

/** One test case: an executable check derived from a scenario. */
export interface QaAgentCase {
  id: string;
  title: string;
  scenarioId?: string;
  requirementId?: string;
  steps: string[];
  expected: string;
}

/** A case together with the status its evidence supports. */
export interface QaAgentCaseResult extends QaAgentCase {
  status: QaCaseStatus;
  actual: string;
  evidenceIds: string[];
  tools: string[];
  filePath?: string;
  /** Why a case was not executed / not applicable. */
  note?: string;
}

/** A defect the QA agent found, with how it was classified. */
export interface QaAgentBug {
  id: string;
  title: string;
  severity: "blocker" | "critical" | "major" | "minor";
  priority: "P0" | "P1" | "P2" | "P3";
  /** Application defect vs. test / environment / infrastructure problem. */
  classification: "application" | "test" | "environment" | "infrastructure";
  steps: string[];
  expected: string;
  actual: string;
  evidenceIds: string[];
  /** How the failure was reproduced, when a tool reproduced it. */
  reproduction?: string;
  suspectedCause?: string;
  filePath?: string;
  status: "open" | "not_reproduced" | "verified_fixed";
}

export interface QaAgentReport {
  status: "PASSED" | "FAILED" | "BLOCKED" | "PARTIAL";
  scope: string[];
  strategy: string[];
  scenarios: QaAgentScenario[];
  cases: QaAgentCaseResult[];
  bugs: QaAgentBug[];
  evidence: QaAgentEvidence[];
  toolsUsed: string[];
  artifacts: string[];
  risks: string[];
  recommendation: string;
  counts: {
    total: number;
    passed: number;
    failed: number;
    blocked: number;
    notTested: number;
    notApplicable: number;
  };
  /** Only present when coverage was actually measured by a tool. */
  coverage?: { measured: true; percent?: number; detail: string };
  /** Why the run could not do what the task asked (environment/tooling). */
  blockedReason?: string;
}

/** A QA node's verdict, as recorded per QA subtask key. */
export type QaVerdict = QaReport["verdict"];

/** One recorded QA check (label + status) as the runner keeps it. */
export interface QaCheckRecord {
  label: string;
  status: string;
  details?: string;
  filePath?: string;
  preExisting?: string[];
  requirementId?: string;
}
