/**
 * The task thread's live block: the step rows and the reasoning shown while a
 * task runs, derived from the events `executionView.liveSteps` returns. Tool
 * events never reach the canonical stream (they have no `agentEvents` entry),
 * so `taskEvents` is the only place the thread can read what the agent is
 * doing right now.
 *
 * Pure, so tests/unit/liveSteps.test.mjs runs it under node:test.
 */

export type LiveStepState = "ok" | "failed" | "active";

export interface LiveStep {
  id: string;
  at: number;
  label: string;
  detail?: string;
  state: LiveStepState;
}

/** One row of the `executionView.liveSteps` event list. */
export interface LiveEventLike {
  id: string;
  type: string;
  at: number;
  payload?: unknown;
}

/** One row of `executionView.liveSteps` `active`. */
export interface ActiveSubtask {
  key: string;
  title?: string | null;
  agentId?: string | null;
  status: string;
  activity?: string | null;
  activityAt?: number | null;
  startedAt?: number | null;
}

type Fields = Record<string, unknown>;

function asRecord(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

function asText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = asText(entry);
    if (text) out.push(text);
  }
  return out;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Detail text longer than this is cut; a step row stays one line. */
export const LIVE_DETAIL_MAX = 160;

function clip(text: string): string {
  return text.length > LIVE_DETAIL_MAX ? `${text.slice(0, LIVE_DETAIL_MAX - 1)}…` : text;
}

/** `ok` / `failed` / still running, from a provider or check status. */
export function liveStepState(status: string | undefined): LiveStepState {
  if (status === "completed" || status === "passed" || status === "clean" || status === "ok") return "ok";
  if (status === "error" || status === "failed" || status === "blocked") return "failed";
  return "active";
}

function commandLine(fields: Fields): string {
  const command = asText(fields.command);
  const args = asList(fields.args);
  return [command, ...args].filter(Boolean).join(" ");
}

/** One step row for a live event, or null when the event says nothing to show. */
export function liveStepOf(event: LiveEventLike): LiveStep | null {
  const fields = asRecord(event.payload) ?? {};
  const base = { id: event.id, at: event.at };

  if (event.type === "native.tool") {
    const title = asText(fields.title);
    const target = asText(fields.target);
    const tool = asText(fields.tool) ?? "tool";
    const error = asText(fields.error);
    return {
      ...base,
      label: clip(title ?? (target ? `${tool} ${target}` : tool)),
      ...(error ? { detail: clip(error) } : {}),
      state: liveStepState(asText(fields.status)),
    };
  }

  if (event.type === "shell.command" || event.type === "command.waiting_approval") {
    const waiting = event.type === "command.waiting_approval";
    const command = clip(commandLine(fields));
    const label = command
      ? `${waiting ? "Waiting for approval" : "Running"} ${command}`
      : waiting
        ? "Waiting for approval to run a command"
        : "Running a command";
    return { ...base, label, state: waiting ? "active" : "ok" };
  }

  if (event.type === "task.check") {
    const label = asText(fields.label) ?? "check";
    return { ...base, label: `Checked ${label}`, state: liveStepState(asText(fields.status)) };
  }

  if (event.type === "fileChanges.updated" || event.type === "fileChanges.applied") {
    const paths = asList(fields.filePaths);
    const first = paths[0];
    return {
      ...base,
      label: paths.length > 0 ? `Changed ${count(paths.length, "file")}` : "Changed files",
      ...(first ? { detail: clip(first) } : {}),
      state: "ok",
    };
  }

  if (event.type === "agent.context") {
    if (fields.repaired === true) return { ...base, label: "Repairing the model answer", state: "active" };
    if (fields.retry === true) return { ...base, label: "Retrying the model answer", state: "active" };
    const paths = asList(fields.readPaths);
    if (paths.length === 0) return null;
    return {
      ...base,
      label: `Reading ${count(paths.length, "file")}`,
      detail: clip(paths.slice(0, 3).join(", ")),
      state: "active",
    };
  }

  if (event.type === "options.waiting") {
    const title = asText(fields.title);
    return {
      ...base,
      label: title ? `Waiting for your pick: ${title}` : "Waiting for your pick",
      state: "active",
    };
  }

  return null;
}

/** The newest steps, oldest first, at most `keep`. */
export function liveStepsOf(events: readonly LiveEventLike[], keep = 6): LiveStep[] {
  const steps: LiveStep[] = [];
  for (const event of events) {
    const step = liveStepOf(event);
    if (step) steps.push(step);
  }
  return steps.length > keep ? steps.slice(steps.length - keep) : steps;
}

/** The orchestrator's latest decision reasoning, or null when none is on record. */
export function latestReasoning(
  events: readonly LiveEventLike[],
): { id: string; at: number; text: string } | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type !== "orchestrator.decision") continue;
    const text = asText(asRecord(event.payload)?.reasoning);
    if (text) return { id: event.id, at: event.at, text };
  }
  return null;
}

/** The subtask that reported the newest activity (several can run at once). */
export function currentSubtask(active: readonly ActiveSubtask[]): ActiveSubtask | null {
  let best: ActiveSubtask | null = null;
  let bestAt = -1;
  for (const subtask of active) {
    const at = subtask.activityAt ?? subtask.startedAt ?? 0;
    if (!best || at >= bestAt) {
      best = subtask;
      bestAt = at;
    }
  }
  return best;
}

/** "Reading 4 files", "Waiting for approval", or the fallback for a silent node. */
export function activityOf(subtask: ActiveSubtask | null): string {
  if (!subtask) return "";
  const activity = asText(subtask.activity);
  if (activity) return activity;
  if (subtask.status === "waiting_approval") return "Waiting for approval";
  return "Starting";
}

/** "12s", "2m 05s", "1h 04m"; empty for a clock that has not started. */
export function elapsedLabel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest ? `${minutes}m ${String(rest).padStart(2, "0")}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}
