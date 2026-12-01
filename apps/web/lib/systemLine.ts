/**
 * Orchestrator/CTO split O4: how the web shows System status lines.
 *
 * A System line is a message with `voice: "system"` (apps/api/functions/lib/systemLine.ts):
 * routing/status only, no agent, no @name. Older chats hold the pre-O3 handoff line an agent
 * posted instead ("Handing this to @Backend for …"); it is shown the same way, as "Sent to Backend".
 *
 * Pure, so tests/unit/systemLine.test.mjs can run it under node:test.
 */
import { isSystemLine } from "@/api/functions/lib/systemLine";
import { roleKeyForMention, roleLabel } from "@/api/functions/lib/roles";

export { isSystemLine };

// Legacy handoff rows stored before structured handoffs; display only.
const LEGACY_HANDOFF = /^(?:Handing this to @([\w.-]+) for [^\n]{1,160}\.|Saya serahkan ke @([\w.-]+) untuk [^\n]{1,160}\.)$/;

type Row = { voice?: string | null; authorType?: string; content?: string | null };

/** Resolve a name captured from a legacy handoff line to a role label, never an agent name. */
export function roleLabelForName(agents: readonly { _id?: string; name?: string; role?: string }[] | undefined, name: string): string {
  const key = roleKeyForMention(name);
  if (key) return roleLabel(key);
  const agent = agents?.find((entry) => entry.name === name || entry._id === name);
  return agent?.role ? roleLabel(agent.role) : name;
}

/** "Sent to Backend" for a legacy handoff line, else null. */
export function legacyHandoffText(row: Row, label: (name: string) => string = (name) => name): string | null {
  if (row.authorType !== "agent" || isSystemLine(row)) return null;
  const match = LEGACY_HANDOFF.exec((row.content ?? "").trim());
  const name = match?.[1] ?? match?.[2];
  return name ? `Sent to ${label(name)}` : null;
}

/**
 * The text of the status row this message renders as, or null for an ordinary message.
 * System lines show their own text; legacy handoff lines show "Sent to X".
 */
export function systemLineText(row: Row, label?: (name: string) => string): string | null {
  if (isSystemLine(row)) {
    let text = (row.content ?? "").trim();
    const routed = /^Sent to ([^.]+)$/.exec(text);
    if (routed && label) return `Sent to ${label(routed[1]!.trim())}`;
    const prefix = "CTO decision: ";
    if (text.startsWith(prefix)) {
      text = text.slice(prefix.length);
      const dash = text.indexOf(" — ");
      const head = (dash > 0 ? text.slice(0, dash) : text).trim();
      return head === "answer directly" ? "CTO answered directly" : `CTO → ${head}`;
    }
    return text || null;
  }
  return legacyHandoffText(row, label);
}

const ROUTED_PREFIX = "Sent to ";
const CTO_DIRECT_TEXT = "CTO answered directly";
const CTO_ROUTED_PREFIX = "CTO → ";

/**
 * True for a row whose only content is routing: a handoff ("Sent to X") or a
 * CTO decision ("CTO answered directly", "CTO → X"). Other System lines report
 * task state and stay visible.
 */
export function isRoutingStatus(row: Row): boolean {
  const text = systemLineText(row);
  if (text === null) return false;
  return text.startsWith(ROUTED_PREFIX) || text === CTO_DIRECT_TEXT || text.startsWith(CTO_ROUTED_PREFIX);
}

/** A System row is never a reply target (no Reply, no quote). */
export const canReplyTo = (row: Row): boolean => systemLineText(row) === null && Boolean(row.content?.trim());

// ── Held task (CTO architecture stop, O2) ───────────────────────────────────
// Mirrors `archStopQuestion` in packages/worker/src/services/runner/archDecision.ts.
const ARCH_STOP_PREFIX = "The CTO recommends stopping before the gated work:";
const ARCH_STOP_SUFFIX = /\n\nResume the plan anyway, or cancel the task\?\s*$/;

/** The answer that resumes a held plan (ARCH_STOP_OPTIONS[0] in archDecision.ts). */
export const ARCH_STOP_RESUME_ANSWER = "Resume the plan";

/** The CTO's reason when the task is held by an architecture stop, else null. */
export function heldStopReason(task: { status?: string; pendingQuestion?: string | null } | null | undefined): string | null {
  if (task?.status !== "waiting_input") return null;
  const question = (task.pendingQuestion ?? "").trim();
  if (!question.startsWith(ARCH_STOP_PREFIX)) return null;
  return question.slice(ARCH_STOP_PREFIX.length).replace(ARCH_STOP_SUFFIX, "").trim() || null;
}

// ── Final report (O2: posted as the Response Owner) ─────────────────────────
const REPORT_OPENING = /^(?:Done\.|Not run\.|Finished, but verification is inconclusive)/;
const ARCH_DECISION = /^(?:Decision:|Architecture decision)/i;

/**
 * Which pinned block a task-thread message belongs to: the final report (shown under the
 * Response Owner's role), a CTO architecture decision, a review note, or null (a reply).
 */
export function threadBlockOf(
  row: Row,
  role: string | undefined,
  responseOwner: string | undefined
): "report" | "decision" | "review" | null {
  if (row.authorType !== "agent" || isSystemLine(row)) return null;
  const text = (row.content ?? "").trim();
  if (role === "reviewer") return "review";
  if (REPORT_OPENING.test(text) && (!responseOwner || !role || role === responseOwner || role === "cto")) return "report";
  if (role === "cto" && ARCH_DECISION.test(text)) return "decision";
  return null;
}
