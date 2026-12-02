/**
 * Plan 061: the one decision "does this chat message create its task now?".
 * Pure on purpose — no FharaRuntime, no LLM, no env — so the rollout can be pinned by
 * a small table of cases. A false answer always leaves today's offer flow in
 * place. Nothing here approves or applies anything.
 */
export interface AutoTaskInput {
  /** Deterministic work shape (change request or polite write request). */
  workShaped: boolean;
  /** "tolong jalankan tes" / "run npm test". */
  runRequest: boolean;
  /** The message picks one of the options the team offered. */
  optionPick: boolean;
  /**
   * The pick is the user's decision on what to build (chat.ts's pick rule),
   * not a preference recorded inside a discussion. Absent or false starts
   * nothing.
   */
  pickIsWork?: boolean;
  pasted: boolean;
  mentionCount: number;
  /** Project field; absent means enabled. */
  autoCreateChatTasks: boolean | undefined;
}

export function shouldAutoCreateTask(input: AutoTaskInput): boolean {
  if (input.autoCreateChatTasks === false) return false;
  if (input.pasted) return false;
  // A pick is the user's decision on the options offered for the work they
  // asked for, so the task starts from the pick: the Create task button is
  // never a second confirmation of the same choice. A pick that only records
  // a preference in a discussion (or one nothing could read) stays chat.
  if (input.optionPick) return input.pickIsWork === true;
  if (input.mentionCount > 0 && !input.workShaped) return false;
  return input.workShaped || input.runRequest;
}

/**
 * Task statuses that already hold the work of their thread: a run is queued,
 * running or parked, so a message in that thread answers/steers it instead of
 * starting a second task for the same request.
 *
 * A thread whose task finished (`done`, `failed`, `rejected`, `cancelled`,
 * `blocked`) holds nothing: a new work-shaped request in it must start a new
 * task, or the request is only discussed and nothing runs.
 */
const THREAD_WORK_STATUSES = new Set(["queued", "running", "paused", "needs_approval", "waiting_input"]);

export function threadHoldsWork(taskStatus: string | null | undefined): boolean {
  return taskStatus !== null && taskStatus !== undefined && THREAD_WORK_STATUSES.has(taskStatus);
}
