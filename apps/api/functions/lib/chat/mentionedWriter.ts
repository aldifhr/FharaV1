import { isCodeWritingRole } from "../roles";
import type { ChatAgent } from "./team";

/**
 * A read-only @mention cannot own work that writes files. Keep writing roles
 * when the user picked one; otherwise redirect to the first writing role,
 * preferring the classifier's routed owners (passed in as `team` order).
 */
export function writerForMentioned(
  mentioned: ChatAgent[],
  team: ChatAgent[],
  workShaped: boolean
): { mentioned: ChatAgent[]; redirected: ChatAgent | null } {
  if (!workShaped || mentioned.length === 0) return { mentioned, redirected: null };
  const writers = mentioned.filter((agent) => isCodeWritingRole(agent.role));
  if (writers.length > 0) return { mentioned: writers, redirected: null };
  const writer = team.find((agent) => isCodeWritingRole(agent.role)) ?? null;
  return { mentioned: writer ? [writer] : [], redirected: writer };
}
