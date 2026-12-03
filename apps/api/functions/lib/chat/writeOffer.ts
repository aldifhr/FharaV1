/**
 * The Create task offer for a chat reply to a write request (create or change
 * files). Pure: no Convex or Node APIs.
 *
 * Chat never writes files and never starts a task by itself: a write request
 * gets a short reply plus this offer (messages.taskOffer), and the Create task
 * button or a bare "gas"/"lanjut" starts it. Only the speaker the message
 * was for offers: an @mentioned agent, or the owner System routed the
 * message to (O3: routed = addressed). The offer names its assignee:
 * an addressed code role (Frontend, Backend, DevOps) takes its own request;
 * otherwise the role the validated classifier route named ("ubah ultimate.html"
 * routed to Frontend), when the team has one. No file name or keyword picks a
 * role here (plan 021).
 *
 * Which request is a write, and what it asks for, is the classifier's read
 * (plan 087): no word table here decides it, and the reply states its own plan.
 */
import { wantsCodeInChat, type ChatTaskOffer } from "./intent";
import { isCodeWritingRole, resolveRoleKey } from "../roles";
import { buildOfferBrief } from "./offerBrief";
import { buildRoutingHint } from "../routingHint";

export interface WriteOfferPlan<A> {
  /** The offer to store on the reply, or null (no offer from this speaker). */
  offer: ChatTaskOffer | null;
  /** Who the task goes to, for the reply prompt ("Frontend"). */
  assignee: A | null;
  /** The user asked to see the code in chat. */
  codeInChat: boolean;
  /**
   * The offer to attach when the reply spent its whole repo tool budget: the
   * scope is bigger than one chat reply, so the task runs the full job. Null for
   * option picks and speakers the user did not address.
   */
  fallback: ChatTaskOffer | null;
}

export function planWriteOffer<A extends { _id: string; name: string; role: string }>(opts: {
  speaker: A;
  isCto: boolean;
  /** The user @mentioned this speaker, or System routed the message to it. */
  addressed: boolean;
  team: A[];
  text: string;
  taskIntent: { kind: string; subtype?: string; runCommands?: string[] };
  optionPick: boolean;
  /** The user @mentioned this speaker (binding), as opposed to System routing it here. */
  mentioned?: boolean;
  /**
   * The route System computed for this turn (lib/chat/owner.ts). Its validated
   * role names the assignee when the speaker is not taking the request itself;
   * its domain and topic ride on the offer's hint.
   */
  route?: { role?: string | null; domain?: string | null; topic?: string } | null;
}): WriteOfferPlan<A> {
  const codeInChat = wantsCodeInChat(opts.text);
  const brief = buildOfferBrief(opts.text);
  const none: WriteOfferPlan<A> = { offer: null, assignee: null, codeInChat, fallback: null };
  if (opts.optionPick || !opts.addressed) return none;
  const runCommands = opts.taskIntent.runCommands;
  // The validated route names a role; only a role that may write files owns the
  // request here. A read-only route (CTO, Lead, QA, Designer) names nobody: the
  // CTO assigns the owner in the task.
  const routedRole = opts.route?.role ? resolveRoleKey(opts.route.role) : null;
  const roleAgent = routedRole
    ? opts.team.find((a) => resolveRoleKey(a.role) === routedRole && isCodeWritingRole(a.role)) ?? null
    : null;
  // An explicit @Role from the user binds the reply's owner. The validated
  // route's role is only a fallback for a speaker that cannot write code.
  const assignee =
    !opts.isCto && (opts.mentioned || isCodeWritingRole(opts.speaker.role)) ? opts.speaker : roleAgent;
  // P1a: what chat decided rides on the offer; the task inherits it as a planner prior.
  const hintFor = (kind: string) =>
    buildRoutingHint({
      source: opts.mentioned ? "mention" : "offer",
      role: (assignee ?? opts.speaker).role,
      domain: opts.route?.domain,
      topic: opts.route?.topic,
      kind,
      text: opts.text,
      hard: opts.mentioned === true,
    });
  // The kind follows the request (an audit stays an audit), never a hard-coded implementation.
  const kind = opts.taskIntent.subtype ?? "implementation";
  if (opts.taskIntent.kind !== "task") {
    if (runCommands?.length) return none;
    const fallback: ChatTaskOffer = { kind, ...(assignee ? { assigneeAgentId: String(assignee._id) } : {}), ...(brief ? { brief } : {}), hint: hintFor(kind) };
    return { ...none, fallback };
  }
  const offer: ChatTaskOffer = {
    kind,
    hint: hintFor(kind),
    ...(runCommands?.length ? { commands: runCommands } : {}),
    ...(assignee && !runCommands?.length ? { assigneeAgentId: String(assignee._id) } : {}),
    ...(brief && !runCommands?.length ? { brief } : {}),
  };
  return { offer, assignee: runCommands?.length ? null : assignee, codeInChat, fallback: null };
}

/**
 * The offer stored on a finished reply: the planned one, else the fallback when
 * the reply spent its whole repo tool budget (the scope is bigger than one chat
 * reply; the task runs the full job). A greeting or a plain answer stores none.
 */
export function offerForReply(
  write: { offer: ChatTaskOffer | null; fallback: ChatTaskOffer | null },
  opts: { budgetHit?: boolean } = {}
): ChatTaskOffer | null {
  if (write.offer || !write.fallback) return write.offer;
  return opts.budgetHit ? write.fallback : null;
}
