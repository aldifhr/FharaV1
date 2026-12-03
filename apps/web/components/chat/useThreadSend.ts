import { useCallback } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { newClientId, optimisticUserRow, withOptimisticRow } from "@/lib/optimisticChat";

/**
 * Idempotent, optimistic thread send (t3code idea #2): every send carries a
 * client id; the bubble draws at once in its own thread, and the server row
 * with the same clientId replaces it (reconcileOptimistic in the timeline).
 * The optimistic row lands in the thread's own list read, never a project one.
 */
export function useThreadSend() {
  const sendMutation = useMutation(api.messages.send).withOptimisticUpdate((store, args) => {
    if (!args.clientId || !args.conversationId) return;
    const listArgs = { conversationId: args.conversationId };
    const current = store.getQuery(api.messages.listByConversation, listArgs);
    if (current === undefined) return;
    const row = optimisticUserRow(
      {
        projectId: args.projectId as string,
        content: args.content,
        clientId: args.clientId,
        ...(args.quotedMessageId ? { quotedMessageId: args.quotedMessageId as string } : {}),
      },
      Date.now(),
    );
    store.setQuery(api.messages.listByConversation, listArgs, withOptimisticRow(current as any[], row as any) as any);
  });
  return useCallback(
    (args: Omit<Parameters<typeof sendMutation>[0], "clientId"> & { clientId?: string }) =>
      sendMutation({ ...args, clientId: args.clientId ?? newClientId() }),
    [sendMutation],
  );
}
