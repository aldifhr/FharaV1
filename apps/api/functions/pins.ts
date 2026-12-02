/**
 * Pinned messages for the thread header's pin chip. Reads the
 * `by_conversation_and_pinned` index (bounded), so the count never depends
 * on the pin being among the newest messages, and a thread shows only its own.
 */
import { query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { getAccessibleConversation } from "./lib/authz";

const PIN_LIMIT = 100;

export const listForConversation = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    await getAccessibleConversation(ctx, args.conversationId);
    return await ctx.db
      .query("messages")
      .withIndex("by_conversation_and_pinned", (q) =>
        q.eq("conversationId", args.conversationId).eq("pinned", true)
      )
      .order("desc")
      .take(PIN_LIMIT);
  },
});
