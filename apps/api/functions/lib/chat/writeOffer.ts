/**
 * The Create task offer for a chat reply to a write request (create or change
 * files). Pure: no FharaRuntime or Node APIs.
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
 */
import { wantsCodeInChat, type ChatTaskOffer } from "./intent";
import { isCodeWritingRole, resolveRoleKey } from "../roles";
import { buildOfferBrief, inferStack, offerPlanLine, replyNeedsTask } from "./offerBrief";
import { buildRoutingHint } from "../routingHint";

export interface WriteOfferPlan<A> {
  /** The offer to store on the reply, or null (no offer from this speaker). */
  offer: ChatTaskOffer | null;
  /** Who the task goes to, for the reply prompt ("Frontend"). */
  assignee: A | null;
  /** The user asked to see the code in chat. */
  codeInChat: boolean;
  /** The one-line plan the reply states ("I'll add a plain HTML index.html at the repo root."), when the request names a file. */
  plan: string | null;
  /**
   * The offer to attach when the classifier read the message as chat but the
   * reply found it needs file writes (offerForReply). Null for option picks,
   * run requests and speakers the user did not address.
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
  /** What the speaker can see of the repo (snapshot text), for the stack and the brief. */
  repoSnapshot?: string | null;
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
  const plan = offerPlanLine(opts.text, inferStack(opts.repoSnapshot));
  const brief = buildOfferBrief(opts.text, plan);
  const none: WriteOfferPlan<A> = { offer: null, assignee: null, codeInChat, plan, fallback: null };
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
      brief: plan,
      text: opts.text,
      hard: opts.mentioned === true,
    });
  // The kind follows the request (an audit stays an audit), not a hard-coded implementation.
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
  return { offer, assignee: runCommands?.length ? null : assignee, codeInChat, plan: runCommands?.length ? null : plan, fallback: null };
}

/**
 * The offer stored on a finished reply: the planned one, else the fallback
 * when the reply spent its whole repo tool budget (the scope is bigger than
 * one chat reply; the task runs the full job) or says the request needs file
 * writes ("Chat can't change files. Want me to create a task for it?"). A
 * greeting or a plain answer stores none.
 */
export function offerForReply(
  write: { offer: ChatTaskOffer | null; fallback: ChatTaskOffer | null },
  reply: string,
  opts: { budgetHit?: boolean } = {}
): ChatTaskOffer | null {
  if (write.offer || !write.fallback) return write.offer;
  if (opts.budgetHit) return write.fallback;
  if (!replyNeedsTask(reply)) return null;
  // The reply found the request needs file writes: an implementation, whatever the subtype said.
  const { fallback } = write;
  return { ...fallback, kind: "implementation", ...(fallback.hint ? { hint: { ...fallback.hint, kind: "implementation" } } : {}) };
}
