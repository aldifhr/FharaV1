/**
 * Who the planner's LLM call runs on, and who answers a conversation-only
 * task. O1 (Orchestrator/CTO split): the planner is system code with no
 * persona. The run's CTO is the only MODEL SOURCE for the planner call; with
 * no enabled CTO there is no source and planning fails explicitly.
 */
import { CAPABILITY, type AgentDefinition } from "@/types";
import { capabilitiesOf, isAgentEnabled } from "./capabilities";
import { resolveRoleKey } from "@/utils/rolePolicy";

const isCtoRole = (agent: AgentDefinition) => resolveRoleKey(agent.role ?? "") === "cto";

export const UNROUTED_CONVERSATION_CAPABILITY = "unrouted:conversation-reply";

/** The run's CTO (including registry aliases), the preferred planner model source. */
export function pickOrchestrator(agents: AgentDefinition[]): AgentDefinition | null {
  const enabled = agents.filter(isAgentEnabled);
  if (enabled.length === 0) return null;
  return enabled.find(isCtoRole) ?? null;
}

/** The run's own CTO/orchestrator, the only planner model source. */
export function pickPlanner(agents: AgentDefinition[]): AgentDefinition | null {
  return pickOrchestrator(agents);
}

/**
 * The agent whose model chain serves the (persona-free) planner call. A run
 * with no enabled CTO has no planner source: there is no last-resort agent.
 */
export function pickPlannerModelSource(agents: AgentDefinition[]): { agent: AgentDefinition; viaTeamMember: boolean } | null {
  const planner = pickPlanner(agents);
  return planner ? { agent: planner, viaTeamMember: false } : null;
}

/**
 * The capability of the reply node of a conversation-only task. Only an
 * explicitly routed role or a registered documentation owner may answer; an
 * unserved reply has no owner and is refused by the scheduler, never assigned
 * to an arbitrary agent or to the CTO.
 */
export function conversationReplyCapability(agents: AgentDefinition[], hintRole?: string): string | null {
  const enabled = agents.filter(isAgentEnabled);
  const firstCapability = (agent: AgentDefinition | undefined) => (agent ? capabilitiesOf(agent)[0] : undefined);
  const hintedKey = hintRole ? resolveRoleKey(hintRole) : null;
  const hinted = hintedKey
    ? firstCapability(enabled.find((agent) => resolveRoleKey(agent.role ?? "") === hintedKey))
    : undefined;
  if (hinted) return hinted;
  const docsOwner = enabled.find((agent) => capabilitiesOf(agent).includes(CAPABILITY.DOCUMENTATION));
  return docsOwner ? CAPABILITY.DOCUMENTATION : null;
}
