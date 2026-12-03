/**
 * The context gauge of the thread a composer writes to: what the thread
 * carries against its 1M-token window, as its last turn measured it
 * (lib/threadContext.ts on the backend measures it and compacts at 90%).
 *
 * The gauge lives beside Send, so it follows the thread the composer sends
 * into: a task thread when one is open, else the project conversation.
 */
import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import type { ThreadContextUsage } from "@/lib/threadContextLabel";

export function useThreadContextUsage(input: {
  projectId: string;
  taskId?: string | null;
  conversationId?: string | null;
}): ThreadContextUsage | null {
  const args = input.taskId
    ? { projectId: input.projectId as never, taskId: input.taskId as never }
    : input.conversationId
      ? { projectId: input.projectId as never, conversationId: input.conversationId as never }
      : null;
  const reading = useQuery(api.threads.threadContext, args ?? "skip") as
    | { usage: ThreadContextUsage; compactedAt: number | null }
    | null
    | undefined;
  return reading?.usage ?? null;
}
