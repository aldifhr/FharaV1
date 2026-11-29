/**
 * The routing decision for a task command the server received without a chat
 * turn (the TaskBoard, the web's "/task"): one classifier call, the same
 * structured decision chat uses, so WHO comes from the model and no keyword in
 * the command picks a role (plan 021).
 *
 * Fails closed: an unavailable or unusable answer leaves the task unrouted
 * (the whole team as its pool and no guessed hint), which the planner already
 * handles. It never invents a role from the words.
 */
import type { ChatLlmConfig } from "./llm";
import { classifyIntent } from "./classify";
import { actionableRouting, type RoutingClassification } from "./routingClassification";
import { ROLE_KEYS } from "../roles";
import type { IntentRoutingContext } from "./intent";

export async function classifyCommandRouting(input: {
  text: string;
  team: Array<{ _id: string; name: string; role: string; capabilities?: string[] }>;
  config: ChatLlmConfig;
}): Promise<RoutingClassification | null> {
  const answer = await classifyIntent(input.text, input.config, null, {
    roles: ROLE_KEYS as unknown as IntentRoutingContext["roles"],
    team: input.team,
  }).catch(() => null);
  return actionableRouting(answer?.owner ?? null);
}
